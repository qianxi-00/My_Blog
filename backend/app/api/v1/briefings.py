"""
DevLog AI 工程精读周刊与策展简报馆 API（GET /api/v1/briefings/issues）

核心设计：
1. 纯标量只读 SQL（严禁读取正文大字段 Article.content_md / ArticleBody.content_md /
   HotTopic.analysis_md / HotTopicBody.analysis_md / ForumPost.content，仅以 SQL
   func.length 计算字数，零 ORM 级联，严格过滤 status == 'published' / 公开论坛，零 PII）；
2. 120s 进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response）；
3. 按 ISO 自然周自动将站内原创深度长文、高分前沿精读（按 review_score DESC, heat_score DESC
   精选每周 Top 6~8 篇高信噪比精品并兼顾五大 AI 领域覆盖）与公开论坛热议话题编排为最近 12~16 期
   《DevLog AI Engineering Briefing · 第 #N 期》，输出镇刊深读、五大领域精选、研究热词云与字数估算。
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timezone
import math
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleBody, ArticleTag, Tag
from ...models.forum import ForumCategory, ForumThread
from ...models.hot_topic import HotTopic, HotTopicBody, HotTopicTag

router = APIRouter(prefix="/briefings", tags=["Briefings"])

# ---------------------------------------------------------------------------
# 五大标准 AI 领域定义与归一规则
# ---------------------------------------------------------------------------

STANDARD_DOMAINS: Tuple[Dict[str, str], ...] = (
    {
        "key": "AI模型",
        "english_label": "Frontier Models & Architecture",
        "tagline": "基座架构、多模态表征、强化学习与后训练演进",
    },
    {
        "key": "AI基础设施",
        "english_label": "Systems, Kernels & Inference Infra",
        "tagline": "推理引擎、GPU 算子内核、KV-Cache 与分布式系统",
    },
    {
        "key": "AI应用",
        "english_label": "Agents, Retrieval & Engineering Apps",
        "tagline": "智能体编排、RAG/SAG2 检索、编程助手与具身应用",
    },
    {
        "key": "AI行业",
        "english_label": "Ecosystem, Open-Source & Research Pulse",
        "tagline": "开源模型生态、评测基准与产研前沿风向",
    },
    {
        "key": "AI政策与安全",
        "english_label": "Alignment, Safety & Governance",
        "tagline": "模型对齐、红队评测、只读沙箱边界与安全治理",
    },
)

DOMAIN_ORDER: Dict[str, int] = {d["key"]: idx for idx, d in enumerate(STANDARD_DOMAINS)}
DOMAIN_META: Dict[str, Dict[str, str]] = {d["key"]: d for d in STANDARD_DOMAINS}

_SERIES_TO_DOMAIN: Dict[str, str] = {
    "embodied-zero-to-vla": "AI模型",
    "agent-engineering": "AI应用",
    "llm-arch-inference": "AI基础设施",
    "rl-post-training": "AI模型",
    "multimodal-world-models": "AI模型",
}

_WEEK_KEY_RE = re.compile(r"^(\d{4})-W(\d{2})$")
_EMAIL_LIKE_RE = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")

# 高信噪比成刊常量
MAX_CURATED_HOTSPOTS_PER_ISSUE = 8
MAX_CURATED_ORIGINALS_PER_ISSUE = 4
MAX_CURATED_FORUM_PER_ISSUE = 4
HIGH_SNR_SCORE_FLOOR = 85
HALL_OF_FAME_SCORE = 90


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _to_date(value: Any) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    raw = str(value).strip()
    if len(raw) >= 10:
        try:
            return date.fromisoformat(raw[:10])
        except ValueError:
            return None
    return None


def _estimate_word_count(char_len: Optional[int], read_time_minutes: Optional[int] = None) -> int:
    raw = int(char_len or 0)
    if raw > 0:
        return raw
    if read_time_minutes is not None and int(read_time_minutes) > 0:
        return int(read_time_minutes) * 450
    return 0


def _estimate_read_minutes(word_count: int, explicit_minutes: Optional[int] = None) -> int:
    if explicit_minutes is not None and int(explicit_minutes) > 0:
        return max(3, min(60, int(explicit_minutes)))
    if word_count <= 0:
        return 8
    return max(3, min(60, int(math.ceil(word_count / 450.0))))


def _format_words_label(total_words: int) -> str:
    safe = max(0, int(total_words))
    if safe >= 10000:
        return f"{safe / 10000.0:.1f} 万字"
    return f"{safe:,} 字"


def _sanitize_public_author(nickname: Optional[str]) -> str:
    raw = str(nickname or "").strip()
    if not raw or _EMAIL_LIKE_RE.search(raw):
        return "社区极客"
    return raw[:32]


def _normalize_domain(
    primary_category: Optional[str],
    topic_tag: Optional[str],
    series_key: Optional[str],
    title: str = "",
) -> str:
    """将热点分类/标签/专栏稳定归一到 5 大标准 AI 领域。"""
    raw_cat = str(primary_category or "").strip()
    if raw_cat in DOMAIN_META:
        return raw_cat

    if series_key and series_key in _SERIES_TO_DOMAIN:
        return _SERIES_TO_DOMAIN[series_key]

    haystack = f"{raw_cat} {topic_tag or ''} {title}".lower()

    if any(k in haystack for k in ("政策", "安全", "对齐", "治理", "红队", "safety", "alignment", "governance", "sandbox", "沙箱")):
        return "AI政策与安全"
    if any(
        k in haystack
        for k in (
            "基础设施",
            "infra",
            "推理",
            "部署",
            "内核",
            "算子",
            "cuda",
            "triton",
            "vllm",
            "sglang",
            "kv-cache",
            "kv cache",
            "sqlite",
            "分布式",
            "量化",
            "batching",
            "prefill",
        )
    ):
        return "AI基础设施"
    if any(
        k in haystack
        for k in (
            "应用",
            "agent",
            "智能体",
            "rag",
            "sag2",
            "mcp",
            "编程",
            "coding",
            "工具",
            "workflow",
            "工作流",
            "gui",
            "computer use",
        )
    ):
        return "AI应用"
    if any(k in haystack for k in ("行业", "生态", "开源", "融资", "基准", "leaderboard", "benchmark", "industry", "open-source")):
        return "AI行业"
    return "AI模型"


def _select_high_snr_hotspots(
    hotspots: Sequence[Dict[str, Any]],
    max_items: int = MAX_CURATED_HOTSPOTS_PER_ISSUE,
) -> List[Dict[str, Any]]:
    """
    每周精选 Top 6~8 篇高信噪比精读（拒绝水文堆砌）：
    1. 优先过滤 review_score >= 85（或无分的早期历史精品），不足时再由高到低补齐；
    2. 严格按 (review_score DESC, heat_score DESC, word_count DESC, id DESC) 排序；
    3. 首轮从每个有产出的标准领域各取第 1 名保证视野均衡，再按综合分填满至 max_items。
    """
    if not hotspots:
        return []

    def _rank_key(item: Dict[str, Any]) -> Tuple[int, float, int, int]:
        score = item["review_score"] if item["review_score"] is not None else -1
        return (score, float(item["heat_score"] or 0.0), int(item["word_count"] or 0), int(item["id"]))

    high_snr = [
        h for h in hotspots if h["review_score"] is None or int(h["review_score"]) >= HIGH_SNR_SCORE_FLOOR
    ]
    lower_pool = [
        h for h in hotspots if h["review_score"] is not None and int(h["review_score"]) < HIGH_SNR_SCORE_FLOOR
    ]

    high_snr.sort(key=_rank_key, reverse=True)
    lower_pool.sort(key=_rank_key, reverse=True)

    # 若高分池足够，严拒低分水文；仅当高分池不足 6 篇时温和补齐
    target_min = min(6, len(hotspots))
    if len(high_snr) >= target_min:
        candidates = high_snr
    else:
        candidates = high_snr + lower_pool[: max(0, target_min - len(high_snr))]

    if len(candidates) <= max_items:
        return candidates

    # 先确保每个有产出的领域至少入选 1 篇头牌，再按分数补满
    selected: List[Dict[str, Any]] = []
    seen_ids: set[int] = set()
    by_domain: Dict[str, List[Dict[str, Any]]] = {}
    for item in candidates:
        by_domain.setdefault(item["domain"], []).append(item)

    domain_heads = [items[0] for items in by_domain.values() if items]
    domain_heads.sort(key=_rank_key, reverse=True)
    for head in domain_heads:
        if len(selected) >= max_items:
            break
        selected.append(head)
        seen_ids.add(head["id"])

    for item in candidates:
        if len(selected) >= max_items:
            break
        if item["id"] not in seen_ids:
            selected.append(item)
            seen_ids.add(item["id"])

    selected.sort(key=_rank_key, reverse=True)
    return selected


def _build_top_tags(
    originals: Sequence[Dict[str, Any]],
    hotspots: Sequence[Dict[str, Any]],
    limit: int = 12,
) -> List[Dict[str, Any]]:
    """聚合本周研究热词云（含 1~5 权重等级，过滤噪音词）。"""
    counter: Counter[str] = Counter()
    noise = {"未分类", "其他", "综合", "默认", "杂谈"}

    for art in originals:
        cat = str(art.get("category") or "").strip()
        if cat and cat not in noise and len(cat) <= 24:
            counter[cat] += 2
        for t in art.get("tags") or ():
            clean = str(t).strip()
            if clean and clean not in noise and len(clean) <= 28:
                counter[clean] += 2

    for hot in hotspots:
        tt = str(hot.get("topic_tag") or "").strip()
        if tt and tt not in noise and len(tt) <= 24:
            counter[tt] += 2
        st = str(hot.get("series_title") or "").strip()
        if st and st not in noise and len(st) <= 24:
            counter[st] += 1
        for t in hot.get("tags") or ():
            clean = str(t).strip()
            if clean and clean not in noise and len(clean) <= 28:
                counter[clean] += 1

    if not counter:
        return []

    top_pairs = counter.most_common(limit)
    max_cnt = max(cnt for _, cnt in top_pairs) or 1
    min_cnt = min(cnt for _, cnt in top_pairs)
    span = max(1, max_cnt - min_cnt)

    result: List[Dict[str, Any]] = []
    for name, cnt in top_pairs:
        if max_cnt == min_cnt:
            weight = 4 if cnt >= 2 else 3
        else:
            weight = 1 + int(round(((cnt - min_cnt) / span) * 4))
        result.append({"name": name, "count": cnt, "weight": max(1, min(5, weight))})
    return result


def _build_editorial_dek(
    lead_story: Optional[Dict[str, Any]],
    domain_highlights: Sequence[Dict[str, Any]],
    top_tags: Sequence[Dict[str, Any]],
    hall_of_fame_count: int,
    original_count: int,
) -> str:
    """生成客观克制的社论级期次导语（零营销废话，直接点出本周核心工程议题）。"""
    parts: List[str] = []
    if lead_story:
        if lead_story["kind"] == "article":
            parts.append(f"本期镇刊由原创长文《{lead_story['title']}》领衔")
        else:
            score_note = f"（{lead_story['review_score']} 分殿堂精读）" if (lead_story.get("review_score") or 0) >= HALL_OF_FAME_SCORE else ""
            parts.append(f"本期头条聚焦《{lead_story['title']}》{score_note}")

    if domain_highlights:
        dom_names = "、".join(d["domain"] for d in domain_highlights[:3])
        parts.append(f"横跨 {dom_names} 等 {len(domain_highlights)} 大前沿方向")

    highlights: List[str] = []
    if original_count > 0:
        highlights.append(f"{original_count} 篇原创长文")
    if hall_of_fame_count > 0:
        highlights.append(f"{hall_of_fame_count} 篇 90+ 高分论文精读")
    if top_tags:
        tag_str = " / ".join(t["name"] for t in top_tags[:3])
        highlights.append(f"焦点关键词涵盖 {tag_str}")

    if highlights:
        parts.append("，".join(highlights))

    return "；".join(parts) + "。" if parts else "本周 AI 工程与前沿论文高信噪比策展简报。"


def _public_article_payload(art: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "item_key": f"article:{art['id']}",
        "id": art["id"],
        "kind": "article",
        "title": art["title"],
        "slug": art["slug"],
        "summary": art["summary"],
        "url": f"/articles/{art['id']}",
        "category": art["category"],
        "domain": art["domain"],
        "topic_tag": None,
        "series_key": None,
        "series_title": None,
        "tags": art["tags"],
        "word_count": art["word_count"],
        "read_time_minutes": art["read_time_minutes"],
        "review_score": None,
        "heat_score": None,
        "view_count": art["view_count"],
        "like_count": art["like_count"],
        "is_pinned": art["is_pinned"],
        "is_hall_of_fame": False,
        "editorial_badge": "镇刊原创" if art["is_pinned"] else "原创深读",
        "published_at": art["published_at"],
    }


def _public_hotspot_payload(hot: Dict[str, Any]) -> Dict[str, Any]:
    r_score = hot["review_score"]
    is_hof = r_score is not None and int(r_score) >= HALL_OF_FAME_SCORE
    if is_hof:
        badge = f"{r_score} 分殿堂精读"
    elif hot["series_title"]:
        badge = "专栏体系课"
    elif r_score is not None:
        badge = f"{r_score} 分严选"
    else:
        badge = "前沿精读"

    return {
        "item_key": f"hotspot:{hot['id']}",
        "id": hot["id"],
        "kind": "hotspot",
        "title": hot["title"],
        "slug": hot["slug"],
        "summary": hot["summary"],
        "url": f"/hotspots/{hot['id']}",
        "category": hot["category"],
        "domain": hot["domain"],
        "topic_tag": hot["topic_tag"],
        "series_key": hot["series_key"],
        "series_title": hot["series_title"],
        "tags": hot["tags"],
        "word_count": hot["word_count"],
        "read_time_minutes": hot["read_time_minutes"],
        "review_score": r_score,
        "heat_score": hot["heat_score"],
        "view_count": None,
        "like_count": None,
        "is_pinned": False,
        "is_hall_of_fame": is_hof,
        "editorial_badge": badge,
        "published_at": hot["published_at"],
    }


def _public_forum_payload(th: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": th["id"],
        "title": th["title"],
        "url": f"/forum/{th['id']}",
        "category": th["category"],
        "thread_kind": th["thread_kind"],
        "author_nickname": th["author_nickname"],
        "reply_count": th["reply_count"],
        "view_count": th["view_count"],
        "like_count": th["like_count"],
        "is_featured": th["is_featured"],
        "is_solved": th["is_solved"],
        "ref_type": th["ref_type"],
        "ref_id": th["ref_id"],
        "ref_title": th["ref_title"],
        "created_at": th["created_at"],
    }


async def _load_briefing_issues_payload(
    db: AsyncSession,
    limit: int = 16,
) -> Dict[str, Any]:
    """纯标量只读 SQL 按 ISO 自然周自动策展《DevLog AI Engineering Briefing》历史期次。"""

    # 1. 已发布原创文章（纯标量元数据 + SQL 侧正文长度计算，零 content_md 读取）
    art_len_main = func.length(func.coalesce(Article.content_md, ""))
    art_len_body = func.length(func.coalesce(ArticleBody.content_md, ""))
    art_char_len = case((art_len_body > art_len_main, art_len_body), else_=art_len_main).label("char_len")

    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.slug,
                Article.summary,
                Article.category,
                Article.is_pinned,
                Article.read_time_minutes,
                Article.view_count,
                Article.like_count,
                Article.published_at,
                Article.created_at,
                art_char_len,
            )
            .outerjoin(ArticleBody, ArticleBody.article_id == Article.id)
            .where(Article.status == "published")
            .order_by(Article.published_at.desc(), Article.id.desc())
        )
    ).all()

    art_ids = [int(r.id) for r in art_rows]
    art_tags_map: Dict[int, List[str]] = {}
    if art_ids:
        at_rows = (
            await db.execute(
                select(ArticleTag.article_id, Tag.name)
                .join(Tag, Tag.id == ArticleTag.tag_id)
                .where(ArticleTag.article_id.in_(art_ids))
            )
        ).all()
        for aid, tname in at_rows:
            if tname:
                art_tags_map.setdefault(int(aid), []).append(str(tname).strip())

    # 2. 已发布 AI 热点与前沿论文精读（纯标量元数据 + SQL 侧正文长度计算，零 analysis_md 读取）
    hot_len_main = func.length(func.coalesce(HotTopic.analysis_md, ""))
    hot_len_body = func.length(func.coalesce(HotTopicBody.analysis_md, ""))
    hot_char_len = case((hot_len_body > hot_len_main, hot_len_body), else_=hot_len_main).label("char_len")

    hot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.review_score,
                HotTopic.heat_score,
                HotTopic.topic_date,
                HotTopic.published_at,
                HotTopic.created_at,
                hot_char_len,
            )
            .outerjoin(HotTopicBody, HotTopicBody.topic_id == HotTopic.id)
            .where(HotTopic.status == "published")
            .order_by(
                HotTopic.topic_date.desc(),
                HotTopic.review_score.desc(),
                HotTopic.heat_score.desc(),
                HotTopic.id.desc(),
            )
        )
    ).all()

    hot_ids = [int(r.id) for r in hot_rows]
    hot_tags_map: Dict[int, List[str]] = {}
    if hot_ids:
        ht_rows = (
            await db.execute(
                select(HotTopicTag.topic_id, Tag.name)
                .join(Tag, Tag.id == HotTopicTag.tag_id)
                .where(HotTopicTag.topic_id.in_(hot_ids))
            )
        ).all()
        for tid, tname in ht_rows:
            if tname:
                hot_tags_map.setdefault(int(tid), []).append(str(tname).strip())

    # 3. 公开论坛热议话题（严格 approved & not hidden，零邮箱/IP/UA 等 PII 字段）
    forum_rows = (
        await db.execute(
            select(
                ForumThread.id,
                ForumThread.title,
                ForumThread.thread_kind,
                ForumThread.author_nickname,
                ForumThread.reply_count,
                ForumThread.view_count,
                ForumThread.like_count,
                ForumThread.is_featured,
                ForumThread.is_solved,
                ForumThread.ref_type,
                ForumThread.ref_id,
                ForumThread.ref_title,
                ForumThread.created_at,
                ForumThread.last_post_at,
                ForumCategory.name.label("category_name"),
            )
            .join(ForumCategory, ForumCategory.id == ForumThread.category_id)
            .where(
                ForumThread.status == "approved",
                ForumThread.is_hidden == False,  # noqa: E712
                ForumCategory.is_active == True,  # noqa: E712
            )
            .order_by(
                ForumThread.is_featured.desc(),
                ForumThread.reply_count.desc(),
                ForumThread.like_count.desc(),
                ForumThread.view_count.desc(),
                ForumThread.id.desc(),
            )
        )
    ).all()

    # 4. 按 ISO 自然周分桶
    week_buckets: Dict[Tuple[int, int], Dict[str, List[Dict[str, Any]]]] = {}

    def _ensure_week(d: date) -> Dict[str, List[Dict[str, Any]]]:
        iso = d.isocalendar()
        key = (int(iso.year), int(iso.week))
        bucket = week_buckets.get(key)
        if bucket is None:
            bucket = {"articles": [], "hotspots": [], "forum": []}
            week_buckets[key] = bucket
        return bucket

    for r in art_rows:
        pub_dt = r.published_at or r.created_at
        d = _to_date(pub_dt)
        if d is None:
            continue
        aid = int(r.id)
        tags = art_tags_map.get(aid, [])[:5]
        word_count = _estimate_word_count(r.char_len, r.read_time_minutes)
        read_minutes = _estimate_read_minutes(word_count, r.read_time_minutes)
        title = str(r.title or "").strip()
        summary = str(r.summary or "").strip() or f"站长原创技术深度长文 · {r.category or '工程笔记'}"
        category = str(r.category or "原创长文").strip()
        domain = _normalize_domain(category, None, None, title=title)

        _ensure_week(d)["articles"].append(
            {
                "id": aid,
                "title": title,
                "slug": r.slug,
                "summary": summary,
                "category": category,
                "domain": domain,
                "tags": tags,
                "word_count": word_count,
                "read_time_minutes": read_minutes,
                "view_count": int(r.view_count or 0),
                "like_count": int(r.like_count or 0),
                "is_pinned": bool(r.is_pinned),
                "published_at": _iso_or_none(pub_dt),
            }
        )

    for r in hot_rows:
        d = _to_date(r.topic_date or r.published_at or r.created_at)
        if d is None:
            continue
        hid = int(r.id)
        tags = hot_tags_map.get(hid, [])[:5]
        word_count = _estimate_word_count(r.char_len)
        read_minutes = _estimate_read_minutes(word_count)
        title = str(r.title or "").strip()
        summary = str(r.summary or "").strip() or f"{r.primary_category or 'AI前沿'}深度研报与架构拆解"
        category = str(r.primary_category or "AI模型").strip()
        r_score = int(r.review_score) if r.review_score is not None else None
        h_score = round(float(r.heat_score or 0.0), 1)
        domain = _normalize_domain(r.primary_category, r.topic_tag, r.series_key, title=title)

        _ensure_week(d)["hotspots"].append(
            {
                "id": hid,
                "title": title,
                "slug": r.slug,
                "summary": summary,
                "category": category,
                "domain": domain,
                "topic_tag": r.topic_tag,
                "series_key": r.series_key,
                "series_title": r.series_title,
                "tags": tags,
                "word_count": word_count,
                "read_time_minutes": read_minutes,
                "review_score": r_score,
                "heat_score": h_score,
                "published_at": _iso_or_none(r.published_at or r.topic_date or r.created_at),
            }
        )

    for r in forum_rows:
        d = _to_date(r.created_at or r.last_post_at)
        if d is None:
            continue
        _ensure_week(d)["forum"].append(
            {
                "id": int(r.id),
                "title": str(r.title or "").strip(),
                "category": str(r.category_name or "技术思辨").strip(),
                "thread_kind": r.thread_kind or "discussion",
                "author_nickname": _sanitize_public_author(r.author_nickname),
                "reply_count": int(r.reply_count or 0),
                "view_count": int(r.view_count or 0),
                "like_count": int(r.like_count or 0),
                "is_featured": bool(r.is_featured),
                "is_solved": bool(r.is_solved),
                "ref_type": r.ref_type,
                "ref_id": int(r.ref_id) if r.ref_id is not None else None,
                "ref_title": r.ref_title,
                "created_at": _iso_or_none(r.created_at),
            }
        )

    # 仅保留至少包含原创或精读的周；若全站仅有论坛帖则优雅退化保留
    substantive_keys = [
        wk for wk, b in week_buckets.items() if b["articles"] or b["hotspots"]
    ]
    active_keys = sorted(substantive_keys if substantive_keys else list(week_buckets.keys()))

    # 按时间升序分配自然期号 #1 .. #N，再取最近 limit 期（倒序：最新一期在前）
    numbered_weeks: List[Tuple[int, Tuple[int, int]]] = [
        (idx, wk) for idx, wk in enumerate(active_keys, start=1)
    ]
    total_issues_count = len(numbered_weeks)
    selected_weeks = list(reversed(numbered_weeks[-limit:])) if limit > 0 else []

    issues: List[Dict[str, Any]] = []
    total_curated_items = 0
    total_hof_papers = 0
    total_orig_articles = 0
    total_forum_discussions = 0
    total_estimated_words = 0

    for issue_number, (iso_year, iso_week) in selected_weeks:
        bucket = week_buckets[(iso_year, iso_week)]
        week_start = date.fromisocalendar(iso_year, iso_week, 1)
        week_end = date.fromisocalendar(iso_year, iso_week, 7)
        week_key = f"{iso_year:04d}-W{iso_week:02d}"
        date_range_label = (
            f"{week_start.strftime('%Y.%m.%d')} — {week_end.strftime('%Y.%m.%d')}"
        )

        # 排序原创长文
        raw_originals = sorted(
            bucket["articles"],
            key=lambda a: (
                1 if a["is_pinned"] else 0,
                a["view_count"],
                a["like_count"],
                a["word_count"],
                a["id"],
            ),
            reverse=True,
        )
        curated_originals = [
            _public_article_payload(a) for a in raw_originals[:MAX_CURATED_ORIGINALS_PER_ISSUE]
        ]

        # 高信噪比精选每周 Top 6~8 篇前沿精读
        raw_hotspots = bucket["hotspots"]
        selected_hotspots_raw = _select_high_snr_hotspots(
            raw_hotspots,
            max_items=MAX_CURATED_HOTSPOTS_PER_ISSUE,
        )
        frontier_picks = [_public_hotspot_payload(h) for h in selected_hotspots_raw]

        # 公开论坛热议话题 Top 4
        raw_forum = sorted(
            bucket["forum"],
            key=lambda f: (
                1 if f["is_featured"] else 0,
                f["reply_count"],
                f["like_count"],
                f["view_count"],
                f["id"],
            ),
            reverse=True,
        )
        forum_discussions = [
            _public_forum_payload(f) for f in raw_forum[:MAX_CURATED_FORUM_PER_ISSUE]
        ]

        # 本期镇刊深读（优先原创头牌，其次高分殿堂精读）
        lead_story: Optional[Dict[str, Any]] = None
        if curated_originals:
            lead_story = dict(curated_originals[0])
            lead_story["editorial_badge"] = "本期镇刊原创"
        elif frontier_picks:
            lead_story = dict(frontier_picks[0])
            if lead_story["is_hall_of_fame"]:
                lead_story["editorial_badge"] = f"镇刊 · {lead_story['review_score']}分殿堂论文"
            else:
                lead_story["editorial_badge"] = "本期镇刊精读"

        # 五大领域突破精选分组
        domain_groups_map: Dict[str, List[Dict[str, Any]]] = {}
        for item in frontier_picks:
            domain_groups_map.setdefault(item["domain"], []).append(item)

        domain_highlights: List[Dict[str, Any]] = []
        for dom_spec in STANDARD_DOMAINS:
            dom_key = dom_spec["key"]
            items_in_dom = domain_groups_map.get(dom_key, [])
            if not items_in_dom:
                continue
            domain_highlights.append(
                {
                    "domain": dom_key,
                    "english_label": dom_spec["english_label"],
                    "tagline": dom_spec["tagline"],
                    "count": len(items_in_dom),
                    "items": items_in_dom,
                }
            )

        # 本周研究热词云（覆盖本周全部原创与精选热点，捕捉真实研究重心）
        top_tags = _build_top_tags(raw_originals, raw_hotspots, limit=12)

        # 统计口径与阅读字数估算（去重汇总本期入选长文与精读）
        seen_word_keys: set[str] = set()
        est_words = 0
        for item in curated_originals + frontier_picks:
            if item["item_key"] not in seen_word_keys:
                seen_word_keys.add(item["item_key"])
                est_words += int(item["word_count"] or 0)
        est_read_minutes = _estimate_read_minutes(est_words) if est_words > 0 else 5

        scores = [
            int(h["review_score"])
            for h in frontier_picks
            if h["review_score"] is not None
        ]
        avg_review_score = round(sum(scores) / len(scores), 1) if scores else None
        hall_of_fame_count = sum(
            1 for h in raw_hotspots if h["review_score"] is not None and int(h["review_score"]) >= HALL_OF_FAME_SCORE
        )
        curated_count = len(curated_originals) + len(frontier_picks) + len(forum_discussions)
        raw_total = len(raw_originals) + len(raw_hotspots) + len(raw_forum)

        dek = _build_editorial_dek(
            lead_story=lead_story,
            domain_highlights=domain_highlights,
            top_tags=top_tags,
            hall_of_fame_count=hall_of_fame_count,
            original_count=len(curated_originals),
        )

        issue_obj = {
            "issue_number": issue_number,
            "issue_code": f"ISSUE #{issue_number:02d}",
            "week_key": week_key,
            "iso_year": iso_year,
            "iso_week": iso_week,
            "title": f"DevLog AI Engineering Briefing · 第 #{issue_number} 期",
            "editorial_dek": dek,
            "week_start": week_start.isoformat(),
            "week_end": week_end.isoformat(),
            "date_range_label": date_range_label,
            "lead_story": lead_story,
            "originals": curated_originals,
            "frontier_picks": frontier_picks,
            "domain_highlights": domain_highlights,
            "forum_discussions": forum_discussions,
            "top_tags": top_tags,
            "stats": {
                "curated_count": curated_count,
                "total_published_in_week": raw_total,
                "original_count": len(raw_originals),
                "curated_original_count": len(curated_originals),
                "hotspot_count": len(raw_hotspots),
                "curated_hotspot_count": len(frontier_picks),
                "hall_of_fame_count": hall_of_fame_count,
                "forum_count": len(raw_forum),
                "curated_forum_count": len(forum_discussions),
                "avg_review_score": avg_review_score,
                "estimated_word_count": est_words,
                "estimated_word_label": _format_words_label(est_words),
                "estimated_read_minutes": est_read_minutes,
            },
        }
        issues.append(issue_obj)

        total_curated_items += curated_count
        total_hof_papers += hall_of_fame_count
        total_orig_articles += len(curated_originals)
        total_forum_discussions += len(forum_discussions)
        total_estimated_words += est_words

    latest = issues[0] if issues else None
    return {
        "summary": {
            "total_issues": total_issues_count,
            "returned_issues": len(issues),
            "latest_issue_number": latest["issue_number"] if latest else 0,
            "latest_week_key": latest["week_key"] if latest else None,
            "total_curated_items": total_curated_items,
            "total_hall_of_fame_papers": total_hof_papers,
            "total_original_articles": total_orig_articles,
            "total_forum_discussions": total_forum_discussions,
            "total_estimated_words": total_estimated_words,
            "total_estimated_words_label": _format_words_label(total_estimated_words),
        },
        "issues": issues,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


BRIEFINGS_WEEKLY_MAX_AGE = 60
BRIEFINGS_PUBLIC_S_MAXAGE = 300
BRIEFINGS_PUBLIC_SWR = 600


@router.get("/weekly")
async def get_weekly_briefings(
    request: Request,
    limit: int = Query(16, ge=1, le=24, description="返回最近期次数量（默认 16 期）"),
    db: AsyncSession = Depends(get_db),
):
    """获取《DevLog AI Engineering Briefing》周刊聚合列表（60s 字节级缓存 + Weak ETag 304，与 /issues 同构）。"""
    cache_key = f"briefings:v1:weekly:{limit}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(
            request,
            hit[0],
            hit[1],
            max_age=BRIEFINGS_WEEKLY_MAX_AGE,
            s_maxage=BRIEFINGS_PUBLIC_S_MAXAGE,
            swr=BRIEFINGS_PUBLIC_SWR,
        )

    payload = await _load_briefing_issues_payload(db, limit=limit)
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=BRIEFINGS_WEEKLY_MAX_AGE)
    return build_public_json_response(
        request,
        raw_bytes,
        etag,
        max_age=BRIEFINGS_WEEKLY_MAX_AGE,
        s_maxage=BRIEFINGS_PUBLIC_S_MAXAGE,
        swr=BRIEFINGS_PUBLIC_SWR,
    )


@router.get("/issues")
async def get_briefing_issues(
    request: Request,
    limit: int = Query(16, ge=1, le=24, description="返回最近期次数量（默认 16 期）"),
    db: AsyncSession = Depends(get_db),
):
    """获取最近 12~16 期《DevLog AI Engineering Briefing》自动策展周刊（纯标量只读 SQL，120s 缓存 + 弱 ETag/304）。"""
    cache_key = f"briefings:v1:issues:{limit}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=120, s_maxage=300, swr=600)

    payload = await _load_briefing_issues_payload(db, limit=limit)
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=120)
    return build_public_json_response(request, raw_bytes, etag, max_age=120, s_maxage=300, swr=600)


@router.get("/issues/{week_key}")
async def get_briefing_issue_by_week(
    week_key: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """按 ISO 周编号（如 2026-W51）获取单期《DevLog AI Engineering Briefing》详情（120s 缓存 + 弱 ETag/304）。"""
    clean_key = week_key.strip().upper()
    if not _WEEK_KEY_RE.match(clean_key):
        raise HTTPException(status_code=400, detail="周刊期次格式应为 YYYY-WNN（例如 2026-W51）")

    cache_key = f"briefings:v1:issue:{clean_key}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=120, s_maxage=300, swr=600)

    full_payload = await _load_briefing_issues_payload(db, limit=24)
    issue = next((it for it in full_payload["issues"] if it["week_key"] == clean_key), None)
    if issue is None:
        raise HTTPException(status_code=404, detail=f"未找到周刊期次 {clean_key}")

    single_payload = {
        "issue": issue,
        "summary": full_payload["summary"],
        "generated_at": full_payload["generated_at"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, single_payload, ttl=120)
    return build_public_json_response(request, raw_bytes, etag, max_age=120, s_maxage=300, swr=600)
