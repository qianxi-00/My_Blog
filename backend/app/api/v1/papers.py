"""
前沿论文与开源代码检索库 API（GET /api/v1/papers/explorer）

核心设计：
1. 纯标量只读 SQL（严禁读取正文大字段 analysis_md / rendered_html、零 ORM 级联加载、
   严格过滤 status == "published"、零 PII 泄露）；
2. 120s 参数化进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response），
   并复用 SQLite data_version 感知基础索引缓存，支持高频筛选与检索毫秒级响应；
3. 自动从 hot_topics + hot_topic_sources + hot_topic_tags 结构化提炼规范 ArXiv ID、
   官方/关联 GitHub 代码仓库、HuggingFace 模型/数据集链接、反 Slop 审稿得分、
   30s 核心结论首条、规范标签与五大标准领域分布。
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import hashlib
import json
import re
from typing import Any, Dict, Iterable, List, Literal, Optional, Sequence, Tuple
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, local_cache
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Tag
from ...models.hot_topic import HotTopic, HotTopicSource, HotTopicTag

router = APIRouter(prefix="/papers", tags=["Papers"])

PaperSortMode = Literal["score", "latest", "heat"]

PAPERS_PUBLIC_MAX_AGE = 120
PAPERS_PUBLIC_S_MAXAGE = 300
PAPERS_PUBLIC_SWR = 600
PAPERS_CACHE_TTL = PAPERS_PUBLIC_MAX_AGE
BASE_INDEX_CACHE_KEY = "papers:v1:base_index"

STANDARD_CATEGORIES: Tuple[str, ...] = (
    "AI模型",
    "AI基础设施",
    "AI应用",
    "AI安全",
    "AI产品",
)
_STANDARD_CATEGORY_BY_LOWER: Dict[str, str] = {cat.lower(): cat for cat in STANDARD_CATEGORIES}


def _build_public_papers_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出论文检索与趋势的公开字节缓存响应（Cache-Control + Weak ETag + 304 Not Modified）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=PAPERS_PUBLIC_MAX_AGE,
        s_maxage=PAPERS_PUBLIC_S_MAXAGE,
        swr=PAPERS_PUBLIC_SWR,
    )


def invalidate_papers_cache() -> None:
    """主动清理本进程内所有论文基础索引、检索库与趋势字节缓存。"""
    local_cache.delete_pattern("papers:*")


def _canonicalize_category_filter(raw: Optional[str]) -> str:
    """将领域筛选参数去空白并归一至标准五大分类大小写，防止大小写分桶互相污染。"""
    cleaned = (raw or "").strip()
    if not cleaned:
        return ""
    return _STANDARD_CATEGORY_BY_LOWER.get(cleaned.lower(), cleaned)


def _normalize_query_text(raw: Optional[str]) -> str:
    """折叠查询关键词多余空白，确保等价查询共享同一缓存分桶。"""
    return " ".join((raw or "").strip().split())

_CATEGORY_KEYWORD_MAP: Tuple[Tuple[str, str], ...] = (
    ("安全", "AI安全"),
    ("对齐", "AI安全"),
    ("security", "AI安全"),
    ("alignment", "AI安全"),
    ("safety", "AI安全"),
    ("鲁棒", "AI安全"),
    ("对抗", "AI安全"),
    ("越狱", "AI安全"),
    ("红队", "AI安全"),
    ("隐私", "AI安全"),
    ("基础设施", "AI基础设施"),
    ("infrastructure", "AI基础设施"),
    ("infra", "AI基础设施"),
    ("架构", "AI基础设施"),
    ("system", "AI基础设施"),
    ("推理", "AI基础设施"),
    ("部署", "AI基础设施"),
    ("集群", "AI基础设施"),
    ("显存", "AI基础设施"),
    ("量化", "AI基础设施"),
    ("vllm", "AI基础设施"),
    ("sglang", "AI基础设施"),
    ("cuda", "AI基础设施"),
    ("kernel", "AI基础设施"),
    ("应用", "AI应用"),
    ("application", "AI应用"),
    ("agent", "AI应用"),
    ("coding", "AI应用"),
    ("编程", "AI应用"),
    ("具身", "AI应用"),
    ("智能体", "AI应用"),
    ("机器人", "AI应用"),
    ("vla", "AI应用"),
    ("rag", "AI应用"),
    ("mcp", "AI应用"),
    ("产品", "AI产品"),
    ("product", "AI产品"),
    ("行业", "AI产品"),
    ("商业", "AI产品"),
    ("产业", "AI产品"),
    ("生态", "AI产品"),
    ("多模态", "AI模型"),
    ("模型", "AI模型"),
    ("model", "AI模型"),
    ("训练", "AI模型"),
    ("强化学习", "AI模型"),
    ("微调", "AI模型"),
    ("论文", "AI模型"),
    ("moe", "AI模型"),
    ("transformer", "AI模型"),
)

_PLACEHOLDER_TAGS = {
    "无",
    "无标签",
    "暂无标签",
    "-",
    "none",
    "null",
    "n/a",
    "na",
}

_GITHUB_RESERVED_OWNERS = {
    "about",
    "account",
    "apps",
    "blog",
    "collections",
    "contact",
    "customer-stories",
    "enterprise",
    "events",
    "explore",
    "features",
    "gist",
    "issues",
    "join",
    "login",
    "logout",
    "marketplace",
    "new",
    "notifications",
    "organizations",
    "orgs",
    "pricing",
    "pulls",
    "readme",
    "search",
    "security",
    "sessions",
    "settings",
    "signup",
    "site",
    "sponsors",
    "stars",
    "team",
    "topics",
    "trending",
    "users",
}

_HF_RESERVED_ROOTS = {
    "blog",
    "chat",
    "collections",
    "datasets",
    "docs",
    "enterprise",
    "inference-endpoints",
    "join",
    "learn",
    "login",
    "models",
    "organizations",
    "papers",
    "posts",
    "pricing",
    "settings",
    "spaces",
    "tasks",
}

_ARXIV_URL_PATTERNS: Tuple[re.Pattern[str], ...] = (
    re.compile(
        r"https?://(?:www\.|export\.)?arxiv\.org/(?:abs|pdf|html|src)/"
        r"(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?/\d{7}(?:v\d+)?)(?:\.pdf)?",
        re.IGNORECASE,
    ),
    re.compile(
        r"https?://(?:www\.)?alphaxiv\.org/(?:abs|overview)/(\d{4}\.\d{4,5}(?:v\d+)?)",
        re.IGNORECASE,
    ),
    re.compile(
        r"https?://(?:www\.)?(?:huggingface\.co|hf\.co)/papers/(\d{4}\.\d{4,5}(?:v\d+)?)",
        re.IGNORECASE,
    ),
)

_ARXIV_TEXT_PATTERNS: Tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\barxiv\s*[:：]\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?/\d{7}(?:v\d+)?)",
        re.IGNORECASE,
    ),
    re.compile(
        r"10\.48550/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)",
        re.IGNORECASE,
    ),
)

_ARXIV_VERSION_SUFFIX_RE = re.compile(r"v\d+$", re.IGNORECASE)
_ARXIV_PURE_ID_RE = re.compile(
    r"^(?:arxiv\s*[:：]\s*)?(\d{4}\.\d{4,5})(?:v\d+)?$",
    re.IGNORECASE,
)

_GITHUB_URL_RE = re.compile(
    r"https?://(?:www\.)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)",
    re.IGNORECASE,
)

_HF_URL_RE = re.compile(
    r"https?://(?:www\.)?(?:huggingface\.co|hf\.co)/([^\s<>\"'`)\]}]+)",
    re.IGNORECASE,
)

_BULLET_PREFIX_RE = re.compile(r"^\s*(?:[-*•▪▸]+|\d+[.、)\]]+)\s*")
_PLACEHOLDER_POINT_RE = re.compile(r"^(?:暂无|信息提炼失败|待补充|无核心要点|n/a|none)", re.IGNORECASE)


def normalize_arxiv_id(raw: Optional[str]) -> Optional[str]:
    """将提取到的 arXiv 编号归一为规范无版本形式（如 2502.12345v2 -> 2502.12345）。"""
    if not raw:
        return None
    cleaned = str(raw).strip().rstrip(".,;:)]}\"'")
    if cleaned.lower().endswith(".pdf"):
        cleaned = cleaned[:-4]
    cleaned = _ARXIV_VERSION_SUFFIX_RE.sub("", cleaned)
    if re.fullmatch(r"\d{4}\.\d{4,5}", cleaned):
        return cleaned
    if re.fullmatch(r"[a-z-]+(?:\.[a-z]{2})?/\d{7}", cleaned, re.IGNORECASE):
        return cleaned.lower()
    return None


def extract_arxiv_id(urls: Sequence[str], texts: Sequence[str]) -> Optional[str]:
    """按优先级从信源 URL 与元数据标量文本中提取规范 ArXiv ID。"""
    for raw_url in urls:
        if not raw_url:
            continue
        url_str = str(raw_url).strip()
        for pat in _ARXIV_URL_PATTERNS:
            m = pat.search(url_str)
            if m:
                norm = normalize_arxiv_id(m.group(1))
                if norm:
                    return norm
    for text in texts:
        if not text:
            continue
        text_str = str(text)
        for pat in _ARXIV_URL_PATTERNS:
            m = pat.search(text_str)
            if m:
                norm = normalize_arxiv_id(m.group(1))
                if norm:
                    return norm
        for pat in _ARXIV_TEXT_PATTERNS:
            m = pat.search(text_str)
            if m:
                norm = normalize_arxiv_id(m.group(1))
                if norm:
                    return norm
    return None


def normalize_github_repo(raw_url: Optional[str]) -> Optional[Tuple[str, str]]:
    """提取规范 GitHub 仓库链接与 `owner/repo`，屏蔽非仓库保留路径。"""
    if not raw_url:
        return None
    m = _GITHUB_URL_RE.search(str(raw_url))
    if not m:
        return None
    owner = m.group(1).strip().strip(".")
    repo = m.group(2).strip().rstrip(".,;:)]}\"'")
    if repo.lower().endswith(".git"):
        repo = repo[:-4]
    if not owner or not repo:
        return None
    if owner.lower() in _GITHUB_RESERVED_OWNERS:
        return None
    if repo.lower() in {"followers", "following", "repositories", "stars", "projects", "packages"}:
        return None
    if not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,38})", owner):
        return None
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", repo):
        return None
    canonical_repo = f"{owner}/{repo}"
    return f"https://github.com/{canonical_repo}", canonical_repo


def extract_github_info(urls: Sequence[str], texts: Sequence[str]) -> Tuple[Optional[str], Optional[str]]:
    """优先从信源 URL（再兜底摘要/要点）提取官方或关联 GitHub 代码仓库。"""
    for raw_url in urls:
        parsed = normalize_github_repo(raw_url)
        if parsed is not None:
            return parsed
    for text in texts:
        if not text or "github.com" not in str(text).lower():
            continue
        parsed = normalize_github_repo(str(text))
        if parsed is not None:
            return parsed
    return None, None


def normalize_hf_url(raw_url: Optional[str]) -> Optional[Tuple[str, str]]:
    """提取规范 HuggingFace 模型/数据集/Space/Paper 链接与简短展示名。"""
    if not raw_url:
        return None
    m = _HF_URL_RE.search(str(raw_url))
    if not m:
        return None
    tail = m.group(1).strip().rstrip("/.,;:)]}\"'")
    if not tail:
        return None
    parts = [p for p in tail.split("/") if p]
    if not parts:
        return None
    first_lower = parts[0].lower()
    if first_lower in {"datasets", "spaces", "models", "papers"}:
        if len(parts) < 2:
            return None
        if first_lower == "papers":
            slug = f"papers/{parts[1]}"
            return f"https://huggingface.co/{slug}", f"paper:{normalize_arxiv_id(parts[1]) or parts[1]}"
        # datasets/org/name or spaces/org/name or models/org/name
        if len(parts) >= 3:
            slug = f"{first_lower}/{parts[1]}/{parts[2]}"
            label = f"{parts[1]}/{parts[2]}"
        else:
            slug = f"{first_lower}/{parts[1]}"
            label = parts[1]
        return f"https://huggingface.co/{slug}", label
    if first_lower in _HF_RESERVED_ROOTS:
        return None
    if len(parts) >= 2:
        slug = f"{parts[0]}/{parts[1]}"
        return f"https://huggingface.co/{slug}", slug
    return f"https://huggingface.co/{parts[0]}", parts[0]


def extract_hf_info(urls: Sequence[str], texts: Sequence[str]) -> Tuple[Optional[str], Optional[str]]:
    """提取 HuggingFace 模型/数据集/论文页链接，优先模型/数据集，次选 HF papers。"""
    paper_fallback: Optional[Tuple[str, str]] = None
    for bucket in (urls, texts):
        for raw in bucket:
            if not raw:
                continue
            low = str(raw).lower()
            if "huggingface.co" not in low and "hf.co" not in low:
                continue
            parsed = normalize_hf_url(str(raw))
            if parsed is None:
                continue
            if "/papers/" in parsed[0]:
                if paper_fallback is None:
                    paper_fallback = parsed
                continue
            return parsed
    return paper_fallback if paper_fallback is not None else (None, None)


def normalize_category(raw: Optional[str], context_text: str = "") -> str:
    """将分类归一至五大标准分类之一（AI模型 / AI基础设施 / AI应用 / AI安全 / AI产品）。"""
    text = str(raw or "").strip()
    if text in STANDARD_CATEGORIES:
        return text
    for candidate in (text, context_text):
        if not candidate or candidate == "其他":
            continue
        compact = (
            candidate.replace(" ", "")
            .replace("\u3000", "")
            .lower()
            .replace("-", "")
            .replace("_", "")
        )
        for canon in STANDARD_CATEGORIES:
            if compact == canon.lower():
                return canon
        for kw, canon in _CATEGORY_KEYWORD_MAP:
            if kw in compact:
                return canon
    return "AI模型"


def _parse_key_points_payload(raw: Any) -> Dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        stripped = raw.strip()
        if stripped.startswith("{"):
            try:
                parsed = json.loads(stripped)
                if isinstance(parsed, dict):
                    return parsed
            except Exception:
                return {}
    return {}


def _extract_clean_points(kp_dict: Dict[str, Any]) -> List[str]:
    raw_candidates: List[str] = []
    for key in ("points", "key_points", "takeaways", "highlights", "tldr"):
        val = kp_dict.get(key)
        if isinstance(val, list):
            for item in val:
                if isinstance(item, dict):
                    text_part = item.get("text") or item.get("point") or item.get("summary") or ""
                    if text_part:
                        raw_candidates.append(str(text_part))
                elif item is not None:
                    raw_candidates.append(str(item))
        elif isinstance(val, str) and val.strip():
            for line in val.splitlines():
                if line.strip():
                    raw_candidates.append(line)
        if raw_candidates:
            break

    cleaned: List[str] = []
    seen: set[str] = set()
    for item in raw_candidates:
        text = _BULLET_PREFIX_RE.sub("", item.strip()).strip()
        if len(text) < 6 or _PLACEHOLDER_POINT_RE.match(text):
            continue
        dedupe_key = text.lower()
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        cleaned.append(text[:240])
        if len(cleaned) >= 3:
            break
    return cleaned


def _extract_core_takeaway(kp_dict: Dict[str, Any], summary: Optional[str]) -> Tuple[str, List[str]]:
    points = _extract_clean_points(kp_dict)
    if points:
        return points[0], points
    fallback = str(summary or "").strip()
    if fallback:
        fallback = re.sub(r"\s+", " ", fallback)
        if len(fallback) > 180:
            fallback = fallback[:177].rstrip() + "..."
        return fallback, []
    return "", []


def _merge_canonical_tags(
    sql_tags: Iterable[str],
    kp_dict: Dict[str, Any],
    topic_tag: Optional[str],
    category: str,
) -> List[str]:
    raw_list: List[str] = []
    for t in sql_tags:
        if t:
            raw_list.append(str(t))
    for key in ("tags", "keywords"):
        val = kp_dict.get(key)
        if isinstance(val, list):
            for item in val:
                if item:
                    raw_list.append(str(item))
        elif isinstance(val, str) and val.strip():
            raw_list.extend(val.split(","))
    if topic_tag:
        raw_list.append(str(topic_tag))

    seen_lower: set[str] = set()
    merged: List[str] = []
    for raw in raw_list:
        cleaned = raw.strip().lstrip("#").strip()
        if not cleaned:
            continue
        low = cleaned.lower()
        if low in _PLACEHOLDER_TAGS or low in seen_lower:
            continue
        seen_lower.add(low)
        merged.append(cleaned)

    if len(merged) > 1:
        non_generic = [t for t in merged if t.lower() != "ai"]
        if non_generic:
            merged = non_generic
    if not merged and category:
        merged.append(category)
    return merged[:8]


def _iso_or_none(val: Any) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.isoformat()
    if isinstance(val, date):
        return val.isoformat()
    return str(val)


def _date_sort_key(published_at: Any, topic_date: Any, created_at: Any) -> str:
    for val in (published_at, topic_date, created_at):
        if val is not None:
            return _iso_or_none(val) or ""
    return ""


def _pick_original_paper_title(sources: Sequence[Dict[str, Any]], arxiv_id: Optional[str]) -> Optional[str]:
    if arxiv_id:
        for src in sources:
            url = str(src.get("source_url") or "")
            title = str(src.get("original_title") or "").strip()
            if title and (arxiv_id in url or "arxiv.org" in url.lower()):
                return title[:240]
    for src in sources:
        title = str(src.get("original_title") or "").strip()
        if title and len(title) >= 8:
            return title[:240]
    return None


def _clean_source_domain(raw_domain: Optional[str], raw_url: Optional[str]) -> Optional[str]:
    candidate = (raw_domain or "").strip().lower()
    if not candidate and raw_url:
        try:
            candidate = (urlparse(str(raw_url).strip()).netloc or "").strip().lower()
        except Exception:
            candidate = ""
    if candidate.startswith("www."):
        candidate = candidate[4:]
    return candidate or None


async def _build_base_papers_index(db: AsyncSession) -> Dict[str, Any]:
    """
    纯标量只读 SQL 构建全站已发布论文/精读结构化索引 + 全局统计快照。
    严禁读取 analysis_md / rendered_html 大字段，仅查 published，零 PII。
    """
    cached = local_cache.get_json(BASE_INDEX_CACHE_KEY)
    if isinstance(cached, dict) and "items" in cached and "stats" in cached:
        return cached

    # 1. 已发布热点标量元数据（零 analysis_md 读取）
    topic_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.summary,
                HotTopic.key_points_json,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.lesson_order,
                HotTopic.review_score,
                HotTopic.heat_score,
                HotTopic.topic_date,
                HotTopic.published_at,
                HotTopic.created_at,
            )
            .where(HotTopic.status == "published")
            .order_by(HotTopic.id.desc())
        )
    ).all()

    # 2. 关联信源标量列（JOIN published，避免 IN 子句超 SQLite 999 参数上限）
    source_rows = (
        await db.execute(
            select(
                HotTopicSource.topic_id,
                HotTopicSource.source_url,
                HotTopicSource.source_domain,
                HotTopicSource.source_name,
                HotTopicSource.original_title,
                HotTopicSource.quality_score,
            )
            .join(HotTopic, HotTopic.id == HotTopicSource.topic_id)
            .where(HotTopic.status == "published")
            .order_by(
                HotTopicSource.topic_id.asc(),
                HotTopicSource.quality_score.desc(),
                HotTopicSource.id.asc(),
            )
        )
    ).all()

    sources_by_topic: Dict[int, List[Dict[str, Any]]] = {}
    for sr in source_rows:
        tid = int(sr.topic_id)
        sources_by_topic.setdefault(tid, []).append(
            {
                "source_url": str(sr.source_url or "").strip(),
                "source_domain": _clean_source_domain(sr.source_domain, sr.source_url),
                "source_name": str(sr.source_name or "").strip(),
                "original_title": str(sr.original_title or "").strip() or None,
            }
        )

    # 3. 关联规范标签（JOIN published）
    tag_rows = (
        await db.execute(
            select(HotTopicTag.topic_id, Tag.name)
            .join(Tag, Tag.id == HotTopicTag.tag_id)
            .join(HotTopic, HotTopic.id == HotTopicTag.topic_id)
            .where(HotTopic.status == "published")
        )
    ).all()

    tags_by_topic: Dict[int, List[str]] = {}
    for tid, tname in tag_rows:
        if tname:
            tags_by_topic.setdefault(int(tid), []).append(str(tname).strip())

    # 4. 结构化提取与全局统计聚合
    items: List[Dict[str, Any]] = []
    cat_stats: Dict[str, Dict[str, int]] = {
        cat: {"count": 0, "with_code_count": 0, "with_arxiv_count": 0}
        for cat in STANDARD_CATEGORIES
    }
    tag_counter: Dict[str, int] = {}

    with_code_count = 0
    with_arxiv_count = 0
    with_hf_count = 0
    hall_of_fame_count = 0
    high_score_88_count = 0
    high_score_85_count = 0
    total_sources_count = len(source_rows)

    for r in topic_rows:
        tid = int(r.id)
        topic_sources = sources_by_topic.get(tid, [])
        kp_dict = _parse_key_points_payload(r.key_points_json)

        source_urls = [s["source_url"] for s in topic_sources if s["source_url"]]
        source_titles = [s["original_title"] for s in topic_sources if s.get("original_title")]
        kp_text = json.dumps(kp_dict, ensure_ascii=False) if kp_dict else ""
        scalar_texts = [
            str(r.title or ""),
            str(r.summary or ""),
            *source_titles,
            kp_text,
        ]

        arxiv_id = extract_arxiv_id(source_urls, scalar_texts)
        arxiv_url = f"https://arxiv.org/abs/{arxiv_id}" if arxiv_id else None
        arxiv_pdf_url = f"https://arxiv.org/pdf/{arxiv_id}" if arxiv_id else None

        github_url, github_repo = extract_github_info(source_urls, scalar_texts)
        hf_url, hf_repo = extract_hf_info(source_urls, scalar_texts)

        category = normalize_category(
            r.primary_category,
            context_text=f"{r.title or ''} {r.topic_tag or ''} {r.series_title or ''}",
        )
        tags = _merge_canonical_tags(
            tags_by_topic.get(tid, []),
            kp_dict,
            r.topic_tag,
            category,
        )
        core_takeaway, key_points = _extract_core_takeaway(kp_dict, r.summary)
        review_score = int(r.review_score) if r.review_score is not None else None
        heat_score = round(float(r.heat_score or 0.0), 1)
        original_paper_title = _pick_original_paper_title(topic_sources, arxiv_id)

        # 全局统计累加
        cat_bucket = cat_stats[category]
        cat_bucket["count"] += 1
        if github_url:
            with_code_count += 1
            cat_bucket["with_code_count"] += 1
        if arxiv_id:
            with_arxiv_count += 1
            cat_bucket["with_arxiv_count"] += 1
        if hf_url:
            with_hf_count += 1
        if review_score is not None:
            if review_score >= 90:
                hall_of_fame_count += 1
            if review_score >= 88:
                high_score_88_count += 1
            if review_score >= 85:
                high_score_85_count += 1

        for t in tags:
            if t not in STANDARD_CATEGORIES:
                tag_counter[t] = tag_counter.get(t, 0) + 1

        pub_iso = _iso_or_none(r.published_at or r.topic_date or r.created_at)
        date_key = _date_sort_key(r.published_at, r.topic_date, r.created_at)

        # 紧凑的公开信源摘要（用于前端引用弹窗，仅保留公开 URL/站点名/原标题）
        compact_sources = [
            {
                "source_url": s["source_url"],
                "source_name": s["source_name"] or s["source_domain"] or "Source",
                "original_title": s["original_title"],
            }
            for s in topic_sources[:5]
            if s["source_url"]
        ]

        haystack = " ".join(
            [
                str(r.title or ""),
                str(original_paper_title or ""),
                str(r.summary or ""),
                core_takeaway,
                str(arxiv_id or ""),
                str(github_repo or ""),
                str(github_url or ""),
                str(hf_repo or ""),
                category,
                str(r.topic_tag or ""),
                str(r.series_title or ""),
                " ".join(tags),
            ]
        ).lower()

        items.append(
            {
                "id": tid,
                "title": r.title,
                "slug": r.slug,
                "url": f"/hotspots/{tid}",
                "original_title": original_paper_title,
                "summary": str(r.summary or "").strip(),
                "core_takeaway": core_takeaway,
                "key_points": key_points,
                "arxiv_id": arxiv_id,
                "arxiv_url": arxiv_url,
                "arxiv_pdf_url": arxiv_pdf_url,
                "github_url": github_url,
                "github_repo": github_repo,
                "hf_url": hf_url,
                "hf_repo": hf_repo,
                "has_code": bool(github_url),
                "has_arxiv": bool(arxiv_id),
                "has_hf": bool(hf_url),
                "review_score": review_score,
                "heat_score": heat_score,
                "category": category,
                "primary_category": r.primary_category or category,
                "topic_tag": r.topic_tag,
                "tags": tags,
                "series_key": r.series_key,
                "series_title": r.series_title,
                "lesson_order": r.lesson_order,
                "source_count": len(topic_sources),
                "sources": compact_sources,
                "topic_date": _iso_or_none(r.topic_date),
                "published_at": pub_iso,
                "_date_key": date_key,
                "_haystack": haystack,
                "_tags_lower": [t.lower() for t in tags]
                + ([str(r.topic_tag).strip().lower()] if r.topic_tag else []),
            }
        )

    top_tags = [
        {"name": name, "count": cnt}
        for name, cnt in sorted(tag_counter.items(), key=lambda kv: (-kv[1], kv[0]))[:16]
    ]

    index_payload = {
        "stats": {
            "total_published": len(items),
            "with_code_count": with_code_count,
            "with_arxiv_count": with_arxiv_count,
            "with_hf_count": with_hf_count,
            "hall_of_fame_count": hall_of_fame_count,
            "high_score_88_count": high_score_88_count,
            "high_score_85_count": high_score_85_count,
            "total_sources_count": total_sources_count,
            "categories": [
                {
                    "name": cat,
                    "count": cat_stats[cat]["count"],
                    "with_code_count": cat_stats[cat]["with_code_count"],
                    "with_arxiv_count": cat_stats[cat]["with_arxiv_count"],
                }
                for cat in STANDARD_CATEGORIES
            ],
            "top_tags": top_tags,
        },
        "items": items,
    }
    local_cache.set_json(BASE_INDEX_CACHE_KEY, index_payload, ttl=PAPERS_CACHE_TTL)
    return index_payload


def _strip_internal_fields(item: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in item.items() if not k.startswith("_")}


def _filter_and_sort_papers(
    base_index: Dict[str, Any],
    *,
    has_code: bool,
    has_arxiv: bool,
    has_hf: bool,
    min_score: Optional[int],
    category: Optional[str],
    tag: Optional[str],
    q: Optional[str],
    sort: PaperSortMode,
    page: int,
    page_size: int,
) -> Dict[str, Any]:
    raw_items: List[Dict[str, Any]] = base_index.get("items", [])

    norm_cat = _canonicalize_category_filter(category)
    norm_cat_lower = norm_cat.lower()
    norm_tag_lower = (tag or "").strip().lower()
    raw_q = _normalize_query_text(q)
    q_arxiv_match = _ARXIV_PURE_ID_RE.match(raw_q) if raw_q else None
    q_tokens = [tok.lower() for tok in raw_q.split() if tok.strip()] if raw_q else []

    filtered: List[Dict[str, Any]] = []
    for item in raw_items:
        if has_code and not item.get("has_code"):
            continue
        if has_arxiv and not item.get("has_arxiv"):
            continue
        if has_hf and not item.get("has_hf"):
            continue
        if min_score is not None:
            sc = item.get("review_score")
            if sc is None or int(sc) < min_score:
                continue
        if norm_cat_lower:
            if (
                str(item.get("category") or "").lower() != norm_cat_lower
                and str(item.get("primary_category") or "").lower() != norm_cat_lower
            ):
                continue
        if norm_tag_lower:
            if norm_tag_lower not in item.get("_tags_lower", []):
                continue
        if q_tokens:
            if q_arxiv_match:
                target_arxiv = q_arxiv_match.group(1).lower()
                item_arxiv = str(item.get("arxiv_id") or "").lower()
                if target_arxiv != item_arxiv and target_arxiv not in item.get("_haystack", ""):
                    continue
            else:
                hay = item.get("_haystack", "")
                if not all(tok in hay for tok in q_tokens):
                    continue
        filtered.append(item)

    if sort == "latest":
        filtered.sort(
            key=lambda x: (
                x.get("_date_key") or "",
                int(x.get("review_score") or 0),
                int(x.get("id") or 0),
            ),
            reverse=True,
        )
    elif sort == "heat":
        filtered.sort(
            key=lambda x: (
                float(x.get("heat_score") or 0.0),
                int(x.get("review_score") or 0),
                x.get("_date_key") or "",
                int(x.get("id") or 0),
            ),
            reverse=True,
        )
    else:
        # sort == "score"
        filtered.sort(
            key=lambda x: (
                int(x.get("review_score") or 0),
                1 if x.get("has_code") else 0,
                1 if x.get("has_arxiv") else 0,
                float(x.get("heat_score") or 0.0),
                x.get("_date_key") or "",
                int(x.get("id") or 0),
            ),
            reverse=True,
        )

    total = len(filtered)
    total_pages = max(1, (total + page_size - 1) // page_size) if total > 0 else 1
    offset = (page - 1) * page_size
    page_items = [_strip_internal_fields(it) for it in filtered[offset : offset + page_size]]

    return {
        "stats": base_index["stats"],
        "items": page_items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "filters": {
            "has_code": has_code,
            "has_arxiv": has_arxiv,
            "has_hf": has_hf,
            "min_score": min_score,
            "category": norm_cat or None,
            "tag": (tag or "").strip() or None,
            "q": raw_q or None,
            "sort": sort,
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


def _build_explorer_cache_key(
    *,
    has_code: bool,
    has_arxiv: bool,
    has_hf: bool,
    min_score: Optional[int],
    category: Optional[str],
    tag: Optional[str],
    q: Optional[str],
    sort: str,
    page: int,
    page_size: int,
) -> str:
    raw = "|".join(
        [
            f"code={int(has_code)}",
            f"arxiv={int(has_arxiv)}",
            f"hf={int(has_hf)}",
            f"score={min_score if min_score is not None else ''}",
            f"cat={_canonicalize_category_filter(category).lower()}",
            f"tag={(tag or '').strip().lower()}",
            f"q={_normalize_query_text(q).lower()}",
            f"sort={sort}",
            f"p={page}",
            f"ps={page_size}",
        ]
    )
    digest = hashlib.blake2b(raw.encode("utf-8"), digest_size=10).hexdigest()
    return f"papers:v1:explorer:{digest}"


_YM_RE = re.compile(r"^(\d{4})-(\d{2})")


def _extract_item_year_month(item: Dict[str, Any]) -> Optional[str]:
    for key in ("topic_date", "published_at", "_date_key"):
        val = item.get(key)
        if not val:
            continue
        m = _YM_RE.match(str(val).strip())
        if m:
            year = int(m.group(1))
            month = int(m.group(2))
            if 2000 <= year <= 2100 and 1 <= month <= 12:
                return f"{year:04d}-{month:02d}"
    return None


def _shift_year_month(year: int, month: int, delta_months: int) -> Tuple[int, int]:
    total = year * 12 + (month - 1) + delta_months
    new_year, zero_month = divmod(total, 12)
    return new_year, zero_month + 1


def _build_month_window(months: int, anchor_ym: str) -> List[str]:
    y, m = int(anchor_ym[:4]), int(anchor_ym[5:7])
    out: List[str] = []
    for offset in range(-(months - 1), 1):
        ny, nm = _shift_year_month(y, m, offset)
        out.append(f"{ny:04d}-{nm:02d}")
    return out


def _aggregate_papers_trends(
    base_index: Dict[str, Any],
    *,
    months: int = 12,
    category: Optional[str] = None,
    anchor_date: Optional[date] = None,
) -> Dict[str, Any]:
    """
    基于只读标量索引聚合近 N 个月前沿论文收录趋势、GitHub 开源率、90+ 殿堂级占比与高频开源技术栈标签。
    """
    raw_items: List[Dict[str, Any]] = base_index.get("items", [])
    norm_cat = _canonicalize_category_filter(category)
    norm_cat_lower = norm_cat.lower()

    scoped_items: List[Dict[str, Any]] = []
    latest_item_ym: Optional[str] = None
    for item in raw_items:
        if norm_cat_lower:
            if (
                str(item.get("category") or "").lower() != norm_cat_lower
                and str(item.get("primary_category") or "").lower() != norm_cat_lower
            ):
                continue
        ym = _extract_item_year_month(item)
        if ym and (latest_item_ym is None or ym > latest_item_ym):
            latest_item_ym = ym
        scoped_items.append(item)

    now_day = anchor_date or datetime.now(timezone.utc).date()
    now_ym = f"{now_day.year:04d}-{now_day.month:02d}"
    anchor_ym = max(now_ym, latest_item_ym) if latest_item_ym else now_ym
    month_keys = _build_month_window(months, anchor_ym)
    month_set = set(month_keys)

    buckets: Dict[str, Dict[str, Any]] = {
        ym: {
            "total": 0,
            "with_code_count": 0,
            "with_arxiv_count": 0,
            "with_hf_count": 0,
            "hall_of_fame_count": 0,
            "score_sum": 0,
            "score_count": 0,
        }
        for ym in month_keys
    }

    tag_total: Dict[str, int] = {}
    tag_with_code: Dict[str, int] = {}

    for item in scoped_items:
        ym = _extract_item_year_month(item)
        in_window = ym in month_set if ym else False
        has_code = bool(item.get("has_code"))
        has_arxiv = bool(item.get("has_arxiv"))
        has_hf = bool(item.get("has_hf"))
        sc = item.get("review_score")
        sc_int = int(sc) if sc is not None else None

        if in_window and ym:
            b = buckets[ym]
            b["total"] += 1
            if has_code:
                b["with_code_count"] += 1
            if has_arxiv:
                b["with_arxiv_count"] += 1
            if has_hf:
                b["with_hf_count"] += 1
            if sc_int is not None:
                b["score_sum"] += sc_int
                b["score_count"] += 1
                if sc_int >= 90:
                    b["hall_of_fame_count"] += 1

        # 统计高频开源技术栈标签（窗口内优先；若窗口内尚无，后面回退全量）
        if in_window:
            for t in item.get("tags") or []:
                if not t or t in STANDARD_CATEGORIES:
                    continue
                tag_total[t] = tag_total.get(t, 0) + 1
                if has_code:
                    tag_with_code[t] = tag_with_code.get(t, 0) + 1

    if not tag_with_code and scoped_items:
        for item in scoped_items:
            has_code = bool(item.get("has_code"))
            for t in item.get("tags") or []:
                if not t or t in STANDARD_CATEGORIES:
                    continue
                tag_total[t] = tag_total.get(t, 0) + 1
                if has_code:
                    tag_with_code[t] = tag_with_code.get(t, 0) + 1

    series: List[Dict[str, Any]] = []
    window_total = 0
    window_with_code = 0
    window_with_arxiv = 0
    window_hall_of_fame = 0
    peak_month: Optional[str] = None
    peak_count = 0

    for ym in month_keys:
        b = buckets[ym]
        tot = b["total"]
        wc = b["with_code_count"]
        wa = b["with_arxiv_count"]
        wh = b["with_hf_count"]
        hof = b["hall_of_fame_count"]
        code_ratio = round((wc / tot) * 100.0, 1) if tot > 0 else 0.0
        hof_ratio = round((hof / tot) * 100.0, 1) if tot > 0 else 0.0
        avg_score = round(b["score_sum"] / b["score_count"], 1) if b["score_count"] > 0 else None

        window_total += tot
        window_with_code += wc
        window_with_arxiv += wa
        window_hall_of_fame += hof
        if tot > peak_count:
            peak_count = tot
            peak_month = ym

        series.append(
            {
                "month": ym,
                "label": f"{int(ym[5:7])}月",
                "total": tot,
                "with_code_count": wc,
                "with_arxiv_count": wa,
                "with_hf_count": wh,
                "hall_of_fame_count": hof,
                "code_ratio": code_ratio,
                "hall_of_fame_ratio": hof_ratio,
                "avg_score": avg_score,
            }
        )

    non_empty = [pt for pt in series if pt["total"] > 0]
    latest_active = non_empty[-1] if non_empty else (series[-1] if series else None)
    if len(non_empty) >= 2:
        prev_active = non_empty[-2]
        code_ratio_delta_pct = round(
            float(latest_active["code_ratio"]) - float(prev_active["code_ratio"]), 1
        )
    else:
        code_ratio_delta_pct = 0.0

    overall_code_ratio = (
        round((window_with_code / window_total) * 100.0, 1) if window_total > 0 else 0.0
    )
    overall_hof_ratio = (
        round((window_hall_of_fame / window_total) * 100.0, 1) if window_total > 0 else 0.0
    )

    open_source_tags = [
        {
            "name": name,
            "with_code_count": code_cnt,
            "total_count": tag_total.get(name, code_cnt),
            "code_ratio": round((code_cnt / max(1, tag_total.get(name, code_cnt))) * 100.0, 1),
        }
        for name, code_cnt in sorted(
            tag_with_code.items(),
            key=lambda kv: (-kv[1], -tag_total.get(kv[0], 0), kv[0]),
        )[:12]
    ]

    return {
        "months": months,
        "category": norm_cat or None,
        "series": series,
        "summary": {
            "window_months": months,
            "window_total": window_total,
            "window_with_code": window_with_code,
            "window_with_arxiv": window_with_arxiv,
            "window_hall_of_fame": window_hall_of_fame,
            "overall_code_ratio": overall_code_ratio,
            "overall_hall_of_fame_ratio": overall_hof_ratio,
            "peak_month": peak_month,
            "peak_count": peak_count,
            "latest_month": latest_active["month"] if latest_active else anchor_ym,
            "latest_count": latest_active["total"] if latest_active else 0,
            "latest_code_ratio": latest_active["code_ratio"] if latest_active else 0.0,
            "code_ratio_delta_pct": code_ratio_delta_pct,
        },
        "open_source_tags": open_source_tags,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


def _build_trends_cache_key(*, months: int, category: Optional[str]) -> str:
    raw = f"m={months}|cat={_canonicalize_category_filter(category).lower()}"
    digest = hashlib.blake2b(raw.encode("utf-8"), digest_size=10).hexdigest()
    return f"papers:v1:trends:{digest}"


@router.get("/trends")
async def get_papers_trends(
    request: Request,
    months: int = Query(12, ge=3, le=24, description="聚合近 N 个月论文与开源趋势序列（默认 12）"),
    category: Optional[str] = Query(None, max_length=64, description="可选：按五大标准领域筛选趋势"),
    db: AsyncSession = Depends(get_db),
):
    """获取近 12 个月站内前沿论文收录、GitHub 开源率、90+ 殿堂级占比与高频开源技术栈标签（LocalVersionedBytesCache + Weak ETag/304）。"""
    cache_key = _build_trends_cache_key(months=months, category=category)
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_papers_response(request, hit[0], hit[1])

    base_index = await _build_base_papers_index(db)
    payload = _aggregate_papers_trends(base_index, months=months, category=category)
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=PAPERS_CACHE_TTL)
    return _build_public_papers_response(request, raw_bytes, etag)


@router.get("/explorer")
async def get_papers_explorer(
    request: Request,
    has_code: bool = Query(False, description="仅看附带 GitHub 开源代码仓库的论文"),
    has_arxiv: bool = Query(False, description="仅看关联 ArXiv 预印本编号的论文"),
    has_hf: bool = Query(False, description="仅看关联 HuggingFace 资源的论文"),
    min_score: Optional[int] = Query(None, ge=0, le=100, description="最低审稿得分（如 85 / 88 / 90）"),
    category: Optional[str] = Query(None, max_length=64, description="按五大标准领域分类筛选"),
    tag: Optional[str] = Query(None, max_length=64, description="按规范技术标签筛选"),
    q: Optional[str] = Query(None, max_length=120, description="按 ArXiv ID、GitHub 仓库名或技术关键词检索"),
    sort: PaperSortMode = Query("score", description="排序方式：score / latest / heat"),
    page: int = Query(1, ge=1, le=500, description="页码（从 1 开始）"),
    page_size: int = Query(18, ge=1, le=60, description="每页条数"),
    db: AsyncSession = Depends(get_db),
):
    """获取结构化前沿论文与开源代码检索库数据（LocalVersionedBytesCache + Weak ETag/304）。"""
    cache_key = _build_explorer_cache_key(
        has_code=has_code,
        has_arxiv=has_arxiv,
        has_hf=has_hf,
        min_score=min_score,
        category=category,
        tag=tag,
        q=q,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_papers_response(request, hit[0], hit[1])

    base_index = await _build_base_papers_index(db)
    payload = _filter_and_sort_papers(
        base_index,
        has_code=has_code,
        has_arxiv=has_arxiv,
        has_hf=has_hf,
        min_score=min_score,
        category=category,
        tag=tag,
        q=q,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=PAPERS_CACHE_TTL)
    return _build_public_papers_response(request, raw_bytes, etag)
