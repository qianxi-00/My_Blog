"""内容质量体检、反 Slop 审计雷达与系统资源遥测服务层（从 admin_ops.py 抽离）

职责边界：
- 纯业务逻辑：热点结构体检（图/表/Mermaid/字数/审稿分）、反 Slop 病灶扫描（口头禅/虚构死链/代码块/摘要/低分）、
  综合健康度评分与分页排序；
- 只读遥测：SQLite 主库/WAL/SHM 体积、预渲染覆盖率、SAG2 只读语料库状态汇总与系统健康检查。
"""

from __future__ import annotations

import asyncio
import importlib.util
import logging
import os
import re
import time as time_mod
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, Iterable, List, Literal, Optional, Sequence

from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.cache import local_cache
from ..core.config import settings
from ..core.redis import CacheKeys, cache_delete, cache_delete_pattern, get_redis
from ..models.article import Article, ArticleBody, ArticleTag
from ..models.forum import ForumThread
from ..models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from ..models.hotspot_bulk import HotspotReworkJob
from ..models.prompt import Prompt
from . import prerender_service
from .email_service import email_service

logger = logging.getLogger(__name__)

_IMG_MD_RE = re.compile(r"!\[[^\]]*\]\([^)\s]+\)")
_IMG_HTML_RE = re.compile(r"<img\b[^>]*\bsrc=", re.IGNORECASE)
_TABLE_SEP_RE = re.compile(r"(?m)^\|[\s:|-]+\|\s*$")
_GFM_TABLE_SEP_RE = re.compile(r"^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?[ \t]*$")
_MERMAID_RE = re.compile(r"```\s*mermaid\b", re.IGNORECASE)
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_FENCE_LINE_RE = re.compile(r"(?m)^[ \t]*```([^\r\n`]*)")

HOTSPOT_SHORT_BODY_CHARS = 4500
ARTICLE_SHORT_BODY_CHARS = 1500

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


_REFS_HEADING_RE = re.compile(r"(?m)^##\s*(?:参考资料|参考文献|参考来源|References)\b", re.IGNORECASE)


def diagnose_hotspot_quality(body_md: Optional[str], review_score: Optional[int]) -> Dict[str, Any]:
    """按 v3 反 Slop 标准诊断单篇热点的审稿分/视觉图/真表格/真代码/参考资料与字数达标情况。"""
    text_md = body_md or ""
    img_count = len(_IMG_MD_RE.findall(text_md)) + len(_IMG_HTML_RE.findall(text_md))
    table_count = len(_TABLE_SEP_RE.findall(text_md))
    mermaid_count = len(_MERMAID_RE.findall(text_md))
    code_block_count = count_non_mermaid_code_blocks(text_md)
    has_references = bool(_REFS_HEADING_RE.search(text_md))
    cjk_count = len(_CJK_RE.findall(text_md))
    char_count = cjk_count if cjk_count > 0 else len(re.sub(r"\s+", "", text_md))

    issues: List[str] = []
    if review_score is None:
        issues.append("未记录审稿分")
    elif review_score < 85:
        issues.append(f"审稿分低于 85 ({review_score})")

    if (img_count + mermaid_count) < 1:
        issues.append("缺少架构图/配图 (0/1)")
    if table_count < 1:
        issues.append("缺少数据对比表 (0/1)")
    if code_block_count < 1:
        issues.append("缺少真实代码块 (0/1)")
    if not has_references:
        issues.append("缺少参考资料章节")
    if char_count < HOTSPOT_SHORT_BODY_CHARS:
        issues.append(f"正文偏短 ({char_count} 字)")

    return {
        "img_count": img_count,
        "table_count": table_count,
        "mermaid_count": mermaid_count,
        "code_block_count": code_block_count,
        "has_references": has_references,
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


def count_mermaid_blocks(md: Optional[str]) -> int:
    """线性扫描 Markdown 正文中的 Mermaid 架构图围栏块数量。"""
    text_md = md or ""
    if "```" not in text_md:
        return 0
    in_fence = False
    count = 0
    for m in _FENCE_LINE_RE.finditer(text_md):
        lang = (m.group(1) or "").strip().split()[0].lower() if (m.group(1) or "").strip() else ""
        if not in_fence:
            in_fence = True
            if lang == "mermaid":
                count += 1
        else:
            in_fence = False
    return count


def count_gfm_tables(md: Optional[str]) -> int:
    """统计正文中的真实 GFM 对比表格数量（剥离围栏代码块防误报，需含表头与 ≥2 列分隔行）。"""
    text_md = md or ""
    if "|" not in text_md or "-" not in text_md:
        return 0
    outside_lines: List[str] = []
    in_fence = False
    for line in text_md.splitlines():
        if _FENCE_LINE_RE.match(line):
            in_fence = not in_fence
            outside_lines.append("")
            continue
        if not in_fence:
            outside_lines.append(line)
    count = 0
    for idx in range(1, len(outside_lines)):
        curr = outside_lines[idx]
        prev = outside_lines[idx - 1]
        if _GFM_TABLE_SEP_RE.match(curr) and "|" in prev and prev.strip() and not _GFM_TABLE_SEP_RE.match(prev):
            count += 1
    return count


def count_body_chars(md: Optional[str]) -> int:
    """统计正文有效字数（中文优先计 CJK 字符，纯英文回退非空白字符数）。"""
    text_md = md or ""
    cjk_count = len(_CJK_RE.findall(text_md))
    return cjk_count if cjk_count > 0 else len(re.sub(r"\s+", "", text_md))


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
    mermaid_count = count_mermaid_blocks(text_md)
    table_count = count_gfm_tables(text_md)
    char_count = count_body_chars(text_md)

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
        "mermaid_count": mermaid_count,
        "table_count": table_count,
        "char_count": char_count,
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
            (diag["img_count"] + diag["mermaid_count"]) < 1
            or diag["table_count"] < 1
            or diag["code_block_count"] < 1
            or not diag["has_references"]
        )
        is_short_body = diag["char_count"] < HOTSPOT_SHORT_BODY_CHARS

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
                "code_block_count": diag["code_block_count"],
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
    with_mermaid_items = 0
    with_table_items = 0
    missing_mermaid_items = 0
    short_body_items = 0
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
        if scanned["mermaid_count"] > 0:
            with_mermaid_items += 1
        else:
            missing_mermaid_items += 1
        if scanned["table_count"] > 0:
            with_table_items += 1
        if scanned["char_count"] < HOTSPOT_SHORT_BODY_CHARS:
            short_body_items += 1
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
        if scanned["mermaid_count"] > 0:
            with_mermaid_items += 1
        else:
            missing_mermaid_items += 1
        if scanned["table_count"] > 0:
            with_table_items += 1
        if scanned["char_count"] < ARTICLE_SHORT_BODY_CHARS:
            short_body_items += 1
        if "short_summary" not in codes:
            good_summary_items += 1
        if scanned["defects"]:
            anomalies_all.append(scanned)

    total_hotspots = len(hotspot_rows)
    total_articles = len(article_rows)
    total_items = total_hotspots + total_articles

    def _pct(num: int, den: int) -> float:
        return round((num / den) * 100.0, 1) if den > 0 else 100.0

    def _safe_pct(num: int, den: int) -> float:
        return round((num / den) * 100.0, 1) if den > 0 else 0.0

    structural_coverage = {
        "sample_size": total_items,
        "hotspot_sample_size": total_hotspots,
        "with_mermaid_count": with_mermaid_items,
        "with_mermaid_pct": _safe_pct(with_mermaid_items, total_items),
        "with_table_count": with_table_items,
        "with_table_pct": _safe_pct(with_table_items, total_items),
        "with_code_block_count": with_code_items,
        "with_code_block_pct": _safe_pct(with_code_items, total_items),
        "excellent_90_plus_count": score_bands["excellent_90_plus"],
        "excellent_90_plus_pct": _safe_pct(score_bands["excellent_90_plus"], total_hotspots),
        "defect_breakdown": {
            "no_code_block": defect_counts["no_code_block"],
            "no_mermaid": missing_mermaid_items,
            "cliche_overuse": defect_counts["cliche_overuse"],
            "short_body": short_body_items,
        },
    }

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
        "structural_coverage": structural_coverage,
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
        "structural_coverage": report["structural_coverage"],
        "defect_counts": report["defect_counts"],
        "storage": storage,
        "anomalies_total": report["anomalies_total"],
        "anomalies": report["anomalies"],
    }


# ---------------------------------------------------------------------------
# Wave 10: Admin Cockpit 3.0 — One-Click Static Cache Refresh & Ecosystem Matrix
# ---------------------------------------------------------------------------

_CST_TZ = timezone(timedelta(hours=8))
_RECONCILE_DOMAINS: tuple[tuple[str, str], ...] = (
    ("article", "原创文章"),
    ("hotspot", "前沿热点"),
    ("prompt", "提示词库"),
    ("forum", "社区论坛"),
)
_SAG2_DOMAIN_ALIASES: Dict[str, str] = {
    "article": "article",
    "articles": "article",
    "hotspot": "hotspot",
    "hotspots": "hotspot",
    "prompt": "prompt",
    "prompts": "prompt",
    "forum": "forum",
    "forum_threads": "forum",
}
_OPEN_PROTOCOL_SPECS: tuple[tuple[str, str, str], ...] = (
    ("rss_feed", "RSS 2.0 订阅源", "/feed.xml"),
    ("atom_feed", "Atom 1.0 订阅源", "/atom.xml"),
    ("json_feed", "JSON Feed 1.1", "/feed.json"),
    ("sitemap", "Sitemap 站点地图", "/sitemap.xml"),
    ("llms_txt", "llms.txt 语料声明", "/llms.txt"),
    ("custom_opml", "定制 OPML 导出", "/api/v1/feeds/custom.opml"),
)
_RESEARCH_OS_MODULE_SPECS: tuple[tuple[str, str, str, str], ...] = (
    ("search_bm25", "统一 BM25 搜索", "app.api.v1.search", "/api/v1/search"),
    ("compare", "架构对决 Compare", "app.api.v1.compare", "/compare"),
    ("deck_srs", "SM-2 知识闪卡 Deck", "app.api.v1.deck", "/deck"),
    ("radar", "四象限技术雷达", "app.api.v1.radar", "/radar"),
    ("benchmarks", "模型基准矩阵", "app.api.v1.benchmarks", "/benchmarks"),
    ("roadmaps", "通关路线图", "app.api.v1.roadmaps", "/roadmaps"),
    ("papers", "开源论文库", "app.api.v1.papers", "/papers"),
    ("collections", "数字专著书架", "app.api.v1.collections", "/collections"),
    ("briefings", "自动精读周刊", "app.api.v1.briefings", "/briefings"),
)


def _mtime_iso_utc(mtime: float) -> str:
    return datetime.fromtimestamp(mtime, tz=timezone.utc).isoformat()


def _scan_static_subdir(directory: Path, suffix: str) -> Dict[str, Any]:
    """扫描静态缓存子目录中的主产物数量、.gz 数量、体积与最新更新时间（只读）。"""
    count = 0
    gz_count = 0
    total_bytes = 0
    latest_mtime: Optional[float] = None
    gz_suffix = f"{suffix}.gz"

    if directory.is_dir():
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    if not entry.is_file():
                        continue
                    name = entry.name
                    if name.endswith(gz_suffix):
                        gz_count += 1
                        continue
                    if not name.endswith(suffix):
                        continue
                    count += 1
                    try:
                        st = entry.stat()
                        total_bytes += int(st.st_size)
                        if latest_mtime is None or st.st_mtime > latest_mtime:
                            latest_mtime = st.st_mtime
                    except OSError:
                        pass
        except OSError as exc:
            logger.warning("扫描静态目录失败 %s: %s", directory, exc)

    return {
        "count": count,
        "gz_count": gz_count,
        "total_bytes": total_bytes,
        "updated_at": _mtime_iso_utc(latest_mtime) if latest_mtime is not None else None,
    }


def _stat_static_file(file_path: Path) -> Dict[str, Any]:
    """检查单个静态快照文件及其 .gz 伴生文件（只读）。"""
    gz_path = file_path.with_name(file_path.name + ".gz")
    if not file_path.is_file():
        return {
            "exists": False,
            "gz_exists": gz_path.is_file(),
            "size_bytes": 0,
            "updated_at": None,
        }
    try:
        st = file_path.stat()
        return {
            "exists": True,
            "gz_exists": gz_path.is_file(),
            "size_bytes": int(st.st_size),
            "updated_at": _mtime_iso_utc(st.st_mtime),
        }
    except OSError:
        return {
            "exists": False,
            "gz_exists": gz_path.is_file(),
            "size_bytes": 0,
            "updated_at": None,
        }


def _collect_static_cache_fs_stats(base_dir: Path) -> Dict[str, Any]:
    """采集 Scheme A 静态预渲染缓存目录统计（纯文件只读）。"""
    seo_articles = _scan_static_subdir(base_dir / "seo" / "articles", ".html")
    seo_hotspots = _scan_static_subdir(base_dir / "seo" / "hotspots", ".html")
    content_hotspots = _scan_static_subdir(base_dir / "content" / "hotspots", ".json")
    content_articles = _scan_static_subdir(base_dir / "content" / "articles", ".json")
    home_bootstrap = _stat_static_file(base_dir / "data" / "home-bootstrap.json")
    hotspots_meta = _stat_static_file(base_dir / "data" / "hotspots-meta.json")

    total_files = (
        seo_articles["count"]
        + seo_hotspots["count"]
        + content_hotspots["count"]
        + content_articles["count"]
        + (1 if home_bootstrap["exists"] else 0)
        + (1 if hotspots_meta["exists"] else 0)
    )
    return {
        "base_dir_exists": base_dir.is_dir(),
        "seo_articles": seo_articles,
        "seo_hotspots": seo_hotspots,
        "content_hotspots": content_hotspots,
        "content_articles": content_articles,
        "home_bootstrap": home_bootstrap,
        "hotspots_meta": hotspots_meta,
        "home_bootstrap_updated_at": home_bootstrap["updated_at"],
        "hotspots_meta_updated_at": hotspots_meta["updated_at"],
        "total_files": total_files,
    }


def _read_sag2_live_domain_counts(
    sag2_data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """以物理只读方式（?mode=ro + PRAGMA query_only=ON）直接读取 sag2_corpus.db 四域文档计数。"""
    from .sag2 import sag2_retriever

    db_path = sag2_retriever.get_sag2_db_path(sag2_data_dir)
    result: Dict[str, Any] = {
        "corpus_ready": False,
        "readonly_mode": True,
        "journal_mode": None,
        "updated_at": None,
        "total_passages": 0,
        "vocab_size": 0,
        "doc_counts": {k: 0 for k, _ in _RECONCILE_DOMAINS},
    }
    if not db_path.is_file():
        return result

    try:
        conn = sag2_retriever._open_readonly_db(db_path)
        try:
            jm_row = conn.execute("PRAGMA journal_mode").fetchone()
            if jm_row and jm_row[0]:
                result["journal_mode"] = str(jm_row[0]).lower()

            meta_map: Dict[str, str] = {}
            try:
                for row in conn.execute("SELECT key, value FROM sag2_meta").fetchall():
                    meta_map[str(row["key"])] = str(row["value"])
            except Exception:
                pass

            result["updated_at"] = meta_map.get("updated_at") or meta_map.get("built_at")
            result["total_passages"] = int(meta_map.get("total_passages") or 0)
            result["vocab_size"] = int(meta_map.get("vocab_size") or 0)

            counts: Dict[str, int] = {k: 0 for k, _ in _RECONCILE_DOMAINS}
            read_from_docs_table = False
            try:
                rows = conn.execute(
                    "SELECT doc_type, COUNT(*) AS cnt FROM sag2_documents GROUP BY doc_type"
                ).fetchall()
                for row in rows:
                    norm = _SAG2_DOMAIN_ALIASES.get(str(row["doc_type"]).strip().lower())
                    if norm:
                        counts[norm] += int(row["cnt"] or 0)
                read_from_docs_table = True
            except Exception:
                pass

            if not read_from_docs_table and meta_map.get("doc_counts_json"):
                parsed = sag2_retriever._safe_json_loads(meta_map.get("doc_counts_json"), {})
                if isinstance(parsed, dict):
                    for raw_k, raw_v in parsed.items():
                        norm = _SAG2_DOMAIN_ALIASES.get(str(raw_k).strip().lower())
                        if norm:
                            counts[norm] += int(raw_v or 0)

            result["doc_counts"] = counts
            result["corpus_ready"] = True
        finally:
            conn.close()
    except Exception as exc:
        logger.warning("只读读取 sag2_corpus.db 实时对账降级: %s", exc)
        result["error"] = str(exc)[:160]

    return result


async def _query_main_db_domain_counts(db: AsyncSession) -> Dict[str, int]:
    """按与 sag2_indexer.py 一致的公开可见口径查询主库四域文档数。"""
    counts: Dict[str, int] = {k: 0 for k, _ in _RECONCILE_DOMAINS}

    queries = (
        ("article", select(func.count(Article.id)).where(Article.status == "published")),
        ("hotspot", select(func.count(HotTopic.id)).where(HotTopic.status == "published")),
        ("prompt", select(func.count(Prompt.id)).where(Prompt.status == "approved")),
        (
            "forum",
            select(func.count(ForumThread.id)).where(
                ForumThread.status == "approved",
                or_(ForumThread.is_hidden.is_(False), ForumThread.is_hidden.is_(None)),
            ),
        ),
    )
    for domain, stmt in queries:
        try:
            counts[domain] = int((await db.execute(stmt)).scalar() or 0)
        except (OperationalError, ProgrammingError) as exc:
            logger.warning("查询主库域 %s 计数降级: %s", domain, exc)
            counts[domain] = 0

    return counts


async def refresh_static_cache_and_snapshots(
    db: AsyncSession,
    *,
    refresh_seo_html: bool = False,
    force_write: bool = False,
    materialize_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    """一键刷新全站 Scheme A 静态热点元数据 + 全局快照 + 清理进程内字节缓存。"""
    t0 = time_mod.perf_counter()
    base_dir = materialize_dir or prerender_service.get_materialize_dir()

    meta_summary = await prerender_service.refresh_static_hotspot_metadata(
        db,
        materialize_dir=base_dir,
        refresh_seo_html=refresh_seo_html,
        refresh_globals=False,
        force_write=force_write,
    )

    globals_refreshed = False
    try:
        await prerender_service.materialize_global_snapshots(db, materialize_dir=base_dir)
        globals_refreshed = True
    except Exception as exc:
        logger.warning("refresh_static_cache_and_snapshots materialize_global_snapshots 降级: %s", exc)

    # 清理核心分布式缓存键（若启用 Redis）与本进程 LocalVersionedBytesCache
    exact_keys = (
        CacheKeys.SETTINGS_PUBLIC,
        CacheKeys.SETTINGS_ALL,
        CacheKeys.STATS_HOME_BOOTSTRAP,
        CacheKeys.STATS_PUBLIC_OVERVIEW,
        CacheKeys.STATS_OVERVIEW,
        CacheKeys.ARTICLES_TAGS,
        CacheKeys.ARTICLES_CATEGORIES,
        CacheKeys.ARTICLES_ARCHIVES,
    )
    for key in exact_keys:
        try:
            await cache_delete(key)
        except Exception:
            pass
    for pattern in ("articles:*", "hotspots:*", "prompts:*", "stats:*", "feeds:*"):
        try:
            await cache_delete_pattern(pattern)
        except Exception:
            pass

    local_cache.clear()
    local_cache.bump_version()

    checked = int(meta_summary.get("total_checked", 0) or 0)
    updated_existing = int(meta_summary.get("updated", 0) or 0)
    created_from_bodies = int(meta_summary.get("created_from_bodies", 0) or 0)
    updated = updated_existing + created_from_bodies
    unchanged = int(meta_summary.get("unchanged", 0) or 0)
    skipped_missing = int(meta_summary.get("skipped_missing", 0) or 0)
    seo_refreshed = int(meta_summary.get("seo_refreshed", 0) or 0)
    errors = int(meta_summary.get("errors", 0) or 0)
    elapsed_ms = round((time_mod.perf_counter() - t0) * 1000.0, 1)

    return {
        "checked": checked,
        "updated": updated,
        "created_from_bodies": created_from_bodies,
        "unchanged": unchanged,
        "skipped_missing": skipped_missing,
        "seo_refreshed": seo_refreshed,
        "errors": errors,
        "globals_refreshed": globals_refreshed,
        "local_cache_cleared": True,
        "elapsed_ms": elapsed_ms,
        "refreshed_at": datetime.now(_CST_TZ).isoformat(),
        "message": (
            f"静态元数据与首页快照已刷新：校验 {checked} 篇、更新 {updated} 篇"
            + ("，全局快照已重建" if globals_refreshed else "（全局快照重建降级）")
            + f"（耗时 {elapsed_ms} ms）"
        ),
    }


def _build_research_os_snapshot(
    *,
    static_cache: Dict[str, Any],
    sag2_ready: bool,
) -> Dict[str, Any]:
    """探测开放协议与 Research OS 核心模块加载状态与进程内字节缓存水位。"""
    feeds_available = importlib.util.find_spec("app.api.v1.feeds") is not None
    open_protocols = [
        {
            "key": key,
            "label": label,
            "path": path,
            "healthy": feeds_available,
        }
        for key, label, path in _OPEN_PROTOCOL_SPECS
    ]

    modules: List[Dict[str, Any]] = []
    for key, label, module_name, route in _RESEARCH_OS_MODULE_SPECS:
        healthy = importlib.util.find_spec(module_name) is not None
        modules.append(
            {
                "key": key,
                "label": label,
                "route": route,
                "healthy": healthy,
            }
        )

    modules.append(
        {
            "key": "sag2_readonly",
            "label": "SAG2 零向量只读检索引擎",
            "route": "/admin/ai-agent",
            "healthy": sag2_ready,
        }
    )
    modules.append(
        {
            "key": "scheme_a_prerender",
            "label": "Scheme A 静态预渲染缓存",
            "route": "/admin/ops",
            "healthy": bool(
                static_cache["home_bootstrap"]["exists"]
                or static_cache["content_hotspots"]["count"] > 0
                or static_cache["seo_hotspots"]["count"] > 0
                or static_cache["seo_articles"]["count"] > 0
            ),
        }
    )

    with local_cache._lock:
        cache_entries = len(local_cache._store)
        cache_bytes = int(local_cache._current_bytes)

    return {
        "total_modules": len(modules),
        "healthy_modules": sum(1 for m in modules if m["healthy"]),
        "local_cache_entries": cache_entries,
        "local_cache_bytes": cache_bytes,
        "modules": modules,
        "open_protocols": open_protocols,
    }


async def collect_ecosystem_status(
    db: AsyncSession,
    *,
    materialize_dir: Optional[Path] = None,
    sag2_data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """汇总静态预渲染缓存统计、主库 vs 只读 SAG2 四域实时对账差值与 Research OS 健康快照。"""
    t0 = time_mod.perf_counter()
    base_dir = materialize_dir or prerender_service.get_materialize_dir()

    main_counts, static_cache, sag2_live = await asyncio.gather(
        _query_main_db_domain_counts(db),
        asyncio.to_thread(_collect_static_cache_fs_stats, base_dir),
        asyncio.to_thread(_read_sag2_live_domain_counts, sag2_data_dir),
    )

    corpus_ready = bool(sag2_live.get("corpus_ready", False))
    sag2_counts = dict(sag2_live.get("doc_counts") or {})

    domains: List[Dict[str, Any]] = []
    by_domain: Dict[str, Dict[str, Any]] = {}
    total_main = 0
    total_sag2 = 0
    total_abs_diff = 0

    for domain_key, label in _RECONCILE_DOMAINS:
        m_cnt = int(main_counts.get(domain_key, 0))
        s_cnt = int(sag2_counts.get(domain_key, 0))
        diff = m_cnt - s_cnt
        abs_diff = abs(diff)
        synced = corpus_ready and diff == 0
        if corpus_ready:
            denom = max(m_cnt, s_cnt)
            sync_rate_pct = 100.0 if denom == 0 else round((min(m_cnt, s_cnt) / denom) * 100.0, 1)
            domain_status = "synced" if synced else "drift"
        else:
            sync_rate_pct = 0.0
            domain_status = "not_built"

        item = {
            "domain": domain_key,
            "label": label,
            "main_count": m_cnt,
            "sag2_count": s_cnt,
            "diff": diff,
            "abs_diff": abs_diff,
            "synced": synced,
            "sync_rate_pct": sync_rate_pct,
            "status": domain_status,
        }
        domains.append(item)
        by_domain[domain_key] = item
        total_main += m_cnt
        total_sag2 += s_cnt
        total_abs_diff += abs_diff

    all_synced = corpus_ready and total_abs_diff == 0
    overall_status = "synced" if all_synced else ("not_built" if not corpus_ready else "drift")

    sag2_reconciliation = {
        "corpus_ready": corpus_ready,
        "readonly_mode": True,
        "journal_mode": sag2_live.get("journal_mode"),
        "updated_at": sag2_live.get("updated_at"),
        "total_passages": int(sag2_live.get("total_passages") or 0),
        "vocab_size": int(sag2_live.get("vocab_size") or 0),
        "total_main": total_main,
        "total_sag2": total_sag2,
        "total_abs_diff": total_abs_diff,
        "all_synced": all_synced,
        "overall_status": overall_status,
        "domains": domains,
        "by_domain": by_domain,
    }

    research_os = _build_research_os_snapshot(
        static_cache=static_cache,
        sag2_ready=corpus_ready,
    )

    return {
        "static_cache": static_cache,
        "sag2_reconciliation": sag2_reconciliation,
        "research_os": research_os,
        "generated_at": datetime.now(_CST_TZ).isoformat(),
        "scan_ms": round((time_mod.perf_counter() - t0) * 1000.0, 1),
    }
