"""
Wave 5+ 间隔重复（SM-2 SRS）AI 知识闪卡纯只读提炼 API。

核心设计：
1. 100% 物理只读、零写库膨胀：所有复习进度与自建闪卡均存浏览器 localStorage，
   后端仅通过纯标量 SQL（最多 4 条 SELECT，零 N+1）动态提炼高价值问答闪卡，
   配合 120s 进程内预序列化字节缓存 + Weak ETag / 304 Not Modified。
2. 四大知识源融合：
   - 源 ①：内置 60 张核心公式/原理基石闪卡（`deck_foundations.FOUNDATION_CARDS`，全量 KaTeX 友好，
     原样保留既有 16 张 `foundation:*` ID 向前兼容浏览器 SM-2 进度）；
   - 源 ②：已发布原创文章（Article.status == 'published'）中**已采纳**的 `ai_intro`
     （严格遵守 ai_intro_adopted == True 红线，绝不泄出未采纳草稿）及核心摘要；
   - 源 ③：一至四期 20 条 AI 教学专栏（236 讲）的已发布 HotTopic（标题 + key_points_json.points + summary），
     未发布讲次自动由 curriculum_catalog 纯只读大纲兜底补全，全量匹配中文简称标签；
   - 源 ④：高分已发布非专栏 HotTopic（review_score >= 90 且含要点或摘要），单条轻量标量 SQL
     提炼并按主题映射至 5 条核心主线（每主线至多 35 张），使每个核心主线均拥有 40–50+ 张高质量 SM-2 闪卡。
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, loads_bytes, local_cache
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleTag, Tag
from ...models.hot_topic import HotTopic
from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
from .deck_foundations import FOUNDATION_CARDS

router = APIRouter(prefix="/deck", tags=["Deck"])

_CST = timezone(timedelta(hours=8))
DECK_PUBLIC_MAX_AGE = 120
DECK_PUBLIC_S_MAXAGE = 300
DECK_PUBLIC_SWR = 600
_DECK_CACHE_KEY = "deck:cards:v1:all"
_DECK_CACHE_TTL = DECK_PUBLIC_MAX_AGE

_CORE_HOTSPOT_TRACKS: Tuple[str, ...] = (
    "embodied-zero-to-vla",
    "agent-engineering",
    "llm-arch-inference",
    "rl-post-training",
    "multimodal-world-models",
)
_HOTSPOT_MIN_REVIEW_SCORE = 90
_HOTSPOT_PER_TRACK_CAP = 35
_HOTSPOT_QUERY_LIMIT = 450

_TRACK_SHORT_LABELS: Dict[str, str] = {
    "foundations": "核心基石公式",
    "originals": "原创深度精读",
    # 一期（5 条核心主线）
    "embodied-zero-to-vla": "具身智能从零入门",
    "agent-engineering": "Agent 工程架构",
    "llm-arch-inference": "大模型架构与推理",
    "rl-post-training": "强化学习与后训练",
    "multimodal-world-models": "多模态与世界模型",
    # 二期（5 条进阶工程主线）
    "gpu-kernel-triton": "GPU 与 Triton 内核",
    "pretrain-data-scaling": "预训练数据与 Scaling",
    "rag-retrieval-systems": "现代 RAG 与混合检索",
    "coding-agent-systems": "Coding Agent 工程",
    "ml-eval-benchmarks": "AI 评测与基准科学",
    # 三期（5 条安全对齐与前沿系统主线）
    "ai-safety-alignment": "AI 安全与红队对齐",
    "mech-interpretability": "机制可解释性电路",
    "ai-for-science-math": "AI4Science 与形式推理",
    "distributed-train-infra": "万卡分布式训练架构",
    "multi-agent-simulation": "多智能体与社会仿真",
    # 四期（5 条端侧与自治落地主线）
    "edge-ondevice-ai": "端侧与边缘 AI 部署",
    "multimodal-app-engineering": "实时多模态应用工程",
    "autonomous-swe-devops": "AI 原生 SRE 与运维",
    "synthetic-env-rl-gym": "可验证环境与 RL 工厂",
    "ai-product-architecture": "AI 产品架构与商业化",
}

_TRACK_ORDER: Tuple[str, ...] = (
    "foundations",
    "originals",
    # Phase 1
    "embodied-zero-to-vla",
    "agent-engineering",
    "llm-arch-inference",
    "rl-post-training",
    "multimodal-world-models",
    # Phase 2
    "gpu-kernel-triton",
    "pretrain-data-scaling",
    "rag-retrieval-systems",
    "coding-agent-systems",
    "ml-eval-benchmarks",
    # Phase 3
    "ai-safety-alignment",
    "mech-interpretability",
    "ai-for-science-math",
    "distributed-train-infra",
    "multi-agent-simulation",
    # Phase 4
    "edge-ondevice-ai",
    "multimodal-app-engineering",
    "autonomous-swe-devops",
    "synthetic-env-rl-gym",
    "ai-product-architecture",
)

# 高分非专栏 HotTopic 归入五大核心主线的确定性关键词词典（全部小写匹配）
_HOTSPOT_TRACK_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "embodied-zero-to-vla": (
        "具身",
        "机器人",
        "机械臂",
        "灵巧手",
        "人形",
        "仿生",
        "vla",
        "embodied",
        "robot",
        "robotics",
        "manipulation",
        "locomotion",
        "sim2real",
        "lerobot",
        "openvla",
        "pi0",
        "π0",
        "gr00t",
        "diffusion policy",
        "action chunk",
        "isaac",
        "mujoco",
        "teleop",
        "自动驾驶",
        "autonomous driving",
    ),
    "rl-post-training": (
        "强化学习",
        "后训练",
        "rlhf",
        "rlvr",
        "grpo",
        "dr.grpo",
        "dapo",
        "rloo",
        "ppo",
        "dpo",
        "simpo",
        "kto",
        "trpo",
        "gae",
        "cql",
        "reward model",
        "奖励模型",
        "策略梯度",
        "policy gradient",
        "过程奖励",
        "prm",
        "偏好优化",
        "对齐",
        "alignment",
        "test-time compute",
        "推理微调",
        "verifiable reward",
        "deepseek-r1",
        "rlaif",
        "constitutional ai",
        "red team",
        "红队",
        "越狱",
        "机制可解释",
        "sae",
    ),
    "agent-engineering": (
        "agent",
        "智能体",
        "mcp",
        "tool use",
        "工具调用",
        "function calling",
        "rag",
        "检索增强",
        "工作流",
        "workflow",
        "coding agent",
        "swe-bench",
        "claude code",
        "cursor",
        "multi-agent",
        "多智能体",
        "langgraph",
        "记忆系统",
        "sandbox",
        "沙盒",
        "browser use",
        "computer use",
        "提示词",
        "prompt injection",
        "context engineering",
        "上下文工程",
        "aiops",
        "sre",
    ),
    "multimodal-world-models": (
        "多模态",
        "世界模型",
        "world model",
        "vlm",
        "mllm",
        "视频生成",
        "文生图",
        "文生视频",
        "diffusion",
        "扩散模型",
        "flow matching",
        "dit",
        "sora",
        "veo",
        "wan2",
        "flux",
        "clip",
        "siglip",
        "vit",
        "navit",
        "3dgs",
        "gaussian splatting",
        "nerf",
        "jepa",
        "v-jepa",
        "语音",
        "asr",
        "tts",
        "ocr",
        "视觉编码",
        "omni",
    ),
    "llm-arch-inference": (
        "推理",
        "inference",
        "kv cache",
        "kv-cache",
        "flashattention",
        "flashmla",
        "mla",
        "moe",
        "vllm",
        "sglang",
        "tensorrt",
        "triton",
        "cuda",
        "gpu",
        "kernel",
        "内核",
        "量化",
        "quantization",
        "fp8",
        "int4",
        "awq",
        "gptq",
        "speculative",
        "投机采样",
        "pagedattention",
        "rope",
        "yarn",
        "mamba",
        "deltanet",
        "transformer",
        "attention",
        "scaling law",
        "预训练",
        "分布式",
        "fsdp",
        "zero",
        "megatron",
        "muon",
        "优化器",
        "算子",
        "长上下文",
        "pd分离",
        "chunked prefill",
        "gguf",
        "llama.cpp",
        "端侧",
    ),
}

_TOPIC_TAG_TO_CORE_TRACK: Dict[str, str] = {
    "推理与部署": "llm-arch-inference",
    "推理优化": "llm-arch-inference",
    "架构与内核": "llm-arch-inference",
    "Agent与工具": "agent-engineering",
    "编程实践": "agent-engineering",
    "多模态": "multimodal-world-models",
    "强化学习": "rl-post-training",
    "安全与对齐": "rl-post-training",
    "具身智能": "embodied-zero-to-vla",
}

_CATEGORY_FALLBACK_TRACK: Dict[str, str] = {
    "ai基础设施": "llm-arch-inference",
    "ai-infrastructure": "llm-arch-inference",
    "ai应用": "agent-engineering",
    "ai产品": "agent-engineering",
    "ai安全": "rl-post-training",
}


def _build_public_deck_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出知识闪卡公开字节缓存响应（Cache-Control + Weak ETag + 304 Not Modified）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=DECK_PUBLIC_MAX_AGE,
        s_maxage=DECK_PUBLIC_S_MAXAGE,
        swr=DECK_PUBLIC_SWR,
    )


def invalidate_deck_cache() -> None:
    """主动清理本进程内所有全量与筛选分桶知识闪卡字节缓存。"""
    local_cache.delete_pattern("deck:*")


def _canonicalize_deck_track(raw: Optional[str]) -> str:
    """规范化卡组 track 筛选参数，使等价别名（rl / RL / 强化学习）共享同一缓存桶。"""
    cleaned = (raw or "").strip()
    if not cleaned:
        return ""
    low = cleaned.lower()
    if low in ("rl", "强化学习"):
        return "rl"
    if low in _TRACK_SHORT_LABELS:
        return low
    return cleaned


def _build_deck_cards_cache_key(
    *,
    track: str,
    source_type: str,
    limit: Optional[int],
) -> str:
    if not track and not source_type and limit is None:
        return _DECK_CACHE_KEY
    raw = f"track={track}|source={source_type}|limit={limit if limit is not None else ''}"
    digest = hashlib.blake2b(raw.encode("utf-8"), digest_size=10).hexdigest()
    return f"deck:cards:v1:q:{digest}"


async def _get_or_load_all_deck_payload(db: AsyncSession) -> Dict[str, Any]:
    """优先复用 LocalVersionedBytesCache 中的全量闪卡快照，避免筛选分桶冷加载重复扫库。"""
    hit = await cache_get_bytes(_DECK_CACHE_KEY)
    if hit is not None:
        try:
            parsed = loads_bytes(hit[0])
            if isinstance(parsed, dict) and isinstance(parsed.get("cards"), list):
                return parsed
        except Exception:
            pass
    payload = await build_deck_cards_payload(db)
    await cache_set_bytes(_DECK_CACHE_KEY, payload, ttl=_DECK_CACHE_TTL)
    return payload


def _clean_text(value: Any, max_len: int = 600) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if len(text) > max_len:
        return text[: max_len - 1].rstrip() + "…"
    return text


def _first_sentence(text: str, max_len: int = 120) -> str:
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return ""
    for sep in ("。", "！", "？", "\n", ". "):
        idx = cleaned.find(sep)
        if 12 <= idx <= max_len:
            return cleaned[: idx + (0 if sep == "\n" else 1)].strip()
    return _clean_text(cleaned, max_len)


def _extract_key_points(raw: Any, limit: int = 5) -> List[str]:
    """安全提取 HotTopic.key_points_json.points 为简洁字符串列表。"""
    if raw is None:
        return []
    obj = raw
    if isinstance(raw, str):
        try:
            obj = json.loads(raw)
        except Exception:
            text = raw.strip()
            return [text[:200]] if text else []

    candidates: List[Any] = []
    if isinstance(obj, list):
        candidates = obj
    elif isinstance(obj, dict):
        for key in ("points", "key_points", "items", "highlights", "takeaways"):
            val = obj.get(key)
            if isinstance(val, list):
                candidates = val
                break

    result: List[str] = []
    seen: Set[str] = set()
    for item in candidates:
        if isinstance(item, dict):
            text = str(item.get("text") or item.get("title") or item.get("point") or "").strip()
        elif isinstance(item, (str, int, float)):
            text = str(item).strip()
        else:
            continue
        if text and text not in seen:
            seen.add(text)
            result.append(_clean_text(text, 220))
            if len(result) >= limit:
                break
    return result


def _parse_adopted_ai_intro(raw: Optional[str]) -> Tuple[str, List[str]]:
    """解析已采纳的 Article.ai_intro JSON，提取 summary 与 questions。"""
    if not raw:
        return "", []
    try:
        parsed = json.loads(raw)
    except Exception:
        return "", []
    if not isinstance(parsed, dict):
        return "", []

    summary = _clean_text(parsed.get("summary") or "", 600)
    raw_qs = parsed.get("questions")
    questions: List[str] = []
    if isinstance(raw_qs, list):
        seen: Set[str] = set()
        for q in raw_qs:
            if isinstance(q, dict):
                q_text = str(q.get("question") or q.get("text") or "").strip()
            elif isinstance(q, str):
                q_text = q.strip()
            else:
                continue
            if len(q_text) >= 6 and q_text not in seen:
                seen.add(q_text)
                questions.append(_clean_text(q_text, 200))
                if len(questions) >= 2:
                    break
    return summary, questions


def _classify_hotspot_to_core_track(
    *,
    title: str,
    summary: str,
    topic_tag: Optional[str],
    primary_category: Optional[str],
) -> str:
    """将高分非专栏 HotTopic 确定性映射到五大核心学习主线之一。"""
    title_low = (title or "").lower()
    summary_low = (summary or "").lower()
    tag_clean = (topic_tag or "").strip()
    cat_low = (primary_category or "").strip().lower()

    scores: Dict[str, int] = {track: 0 for track in _CORE_HOTSPOT_TRACKS}

    if tag_clean in _TOPIC_TAG_TO_CORE_TRACK:
        scores[_TOPIC_TAG_TO_CORE_TRACK[tag_clean]] += 4
    if cat_low in _CATEGORY_FALLBACK_TRACK:
        scores[_CATEGORY_FALLBACK_TRACK[cat_low]] += 2

    for track, keywords in _HOTSPOT_TRACK_KEYWORDS.items():
        for kw in keywords:
            if kw in title_low:
                scores[track] += 5
            elif kw in summary_low:
                scores[track] += 2

    # 确定性决胜：按优先级顺序选最高分主线；若全 0 则回落至大模型架构与推理
    best_track = "llm-arch-inference"
    best_score = 0
    for track in _CORE_HOTSPOT_TRACKS:
        if scores[track] > best_score:
            best_score = scores[track]
            best_track = track
    return best_track


async def build_deck_cards_payload(db: AsyncSession) -> Dict[str, Any]:
    """纯标量只读 SQL 提炼全站知识闪卡（60 张基石公式 + 原创文章 + 20 专栏 236 讲 + 高分前沿热点）。"""
    cards: List[Dict[str, Any]] = []

    # 1. 内置 60 张精选核心公式/原理基石卡
    for card in FOUNDATION_CARDS:
        cards.append(dict(card))

    # 2. 原创文章（纯标量列，零 selectin 级联；严守 ai_intro_adopted 红线）
    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.slug,
                Article.title,
                Article.summary,
                Article.category,
                Article.ai_intro,
                Article.ai_intro_adopted,
            )
            .where(Article.status == "published")
            .order_by(
                Article.ai_intro_adopted.desc(),
                Article.is_pinned.desc(),
                Article.like_count.desc(),
                Article.id.desc(),
            )
            .limit(60)
        )
    ).all()

    art_ids = [int(r.id) for r in art_rows]
    art_tags_map: Dict[int, List[str]] = {}
    if art_ids:
        tag_rows = (
            await db.execute(
                select(ArticleTag.article_id, Tag.name)
                .join(Tag, Tag.id == ArticleTag.tag_id)
                .where(ArticleTag.article_id.in_(art_ids))
            )
        ).all()
        for aid, tname in tag_rows:
            cleaned = (tname or "").strip()
            if cleaned:
                bucket = art_tags_map.setdefault(int(aid), [])
                if cleaned not in bucket and len(bucket) < 4:
                    bucket.append(cleaned)

    article_card_count = 0
    for row in art_rows:
        aid = int(row.id)
        title = _clean_text(row.title, 160)
        if not title:
            continue
        slug = (row.slug or "").strip()
        source_url = f"/articles/{slug or aid}"
        summary_fallback = _clean_text(row.summary or "", 520)

        tags = list(art_tags_map.get(aid, []))
        cat = (row.category or "").strip()
        if cat and cat not in tags and len(tags) < 4:
            tags.append(cat)
        if not tags:
            tags = ["原创精读"]

        # 安全红线：未采纳的 ai_intro 绝不可读取或泄出
        adopted = bool(row.ai_intro_adopted)
        intro_summary, intro_questions = _parse_adopted_ai_intro(row.ai_intro) if adopted else ("", [])
        answer_core = intro_summary or summary_fallback
        if not answer_core:
            continue

        if intro_questions:
            for q_idx, q_text in enumerate(intro_questions, start=1):
                cards.append(
                    {
                        "id": f"article:{aid}:q{q_idx}",
                        "deck_track": "originals",
                        "deck_track_label": _TRACK_SHORT_LABELS["originals"],
                        "question": f"{q_text}",
                        "answer": (
                            f"**源自原创深度长文《{title}》**\n\n"
                            f"{answer_core}\n\n"
                            f"- 建议结合原文推导细节与工程代码上下文进一步核对边界条件。"
                        ),
                        "key_insight": _first_sentence(answer_core) or f"重温《{title}》核心设计取舍。",
                        "source_type": "article",
                        "source_id": aid,
                        "source_title": title,
                        "source_url": source_url,
                        "tags": tags,
                        "difficulty": "intermediate",
                    }
                )
                article_card_count += 1
        else:
            cards.append(
                {
                    "id": f"article:{aid}:summary",
                    "deck_track": "originals",
                    "deck_track_label": _TRACK_SHORT_LABELS["originals"],
                    "question": f"在《{title}》中，作者解决的核心问题、关键架构思路与工程结论是什么？",
                    "answer": answer_core,
                    "key_insight": _first_sentence(answer_core) or f"回顾《{title}》的核心技术结论。",
                    "source_type": "article",
                    "source_id": aid,
                    "source_title": title,
                    "source_url": source_url,
                    "tags": tags,
                    "difficulty": "intermediate",
                }
            )
            article_card_count += 1

    # 3. 一至四期 20 条 AI 教学专栏（236 讲）：优先融合已发布 HotTopic 的 key_points_json.points + summary
    curr_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.slug,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.topic_tag,
                HotTopic.key_points_json,
            )
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.is_not(None),
                HotTopic.series_key != "",
            )
            .order_by(
                HotTopic.series_key.asc(),
                func.coalesce(HotTopic.lesson_order, 999).asc(),
                HotTopic.id.asc(),
            )
        )
    ).all()

    published_by_slot: Dict[Tuple[str, int], Any] = {}
    extra_published: List[Any] = []
    for row in curr_rows:
        s_key = (row.series_key or "").strip()
        order = int(row.lesson_order) if row.lesson_order is not None else 0
        if s_key and order > 0 and (s_key, order) not in published_by_slot:
            published_by_slot[(s_key, order)] = row
        else:
            extra_published.append(row)

    curriculum_card_count = 0
    seen_curr_ids: Set[str] = set()

    for track in CURRICULUM_TRACKS:
        s_key = str(track["series_key"])
        track_label = _TRACK_SHORT_LABELS.get(s_key, str(track["series_title"]))
        default_tag = str(track.get("topic_tag") or "").strip()

        for lesson in track.get("lessons", []):
            order = int(lesson["lesson_order"])
            card_id = f"curriculum:{s_key}:l{order:02d}"
            seen_curr_ids.add(card_id)

            pub = published_by_slot.get((s_key, order))
            if pub is not None:
                hid = int(pub.id)
                l_title = _clean_text(pub.title or lesson["title"], 160)
                points = _extract_key_points(pub.key_points_json, limit=5)
                pub_summary = _clean_text(pub.summary or "", 420)
                diff = (pub.difficulty_level or lesson.get("difficulty_level") or "intermediate").strip()
                t_tag = (pub.topic_tag or default_tag).strip()

                answer_parts: List[str] = []
                if pub_summary:
                    answer_parts.append(pub_summary)
                if points:
                    answer_parts.append("**核心要点：**\n" + "\n".join(f"- {pt}" for pt in points))
                elif lesson.get("worked_example_spec"):
                    answer_parts.append(f"**推演实例：** {_clean_text(lesson['worked_example_spec'], 320)}")

                answer_md = "\n\n".join(answer_parts) or _clean_text(lesson["learning_goal"], 360)
                insight = (
                    points[0]
                    if points
                    else _first_sentence(pub_summary or lesson["learning_goal"])
                )
                tags = [t for t in (track_label, t_tag, f"第{order}讲") if t]
                if s_key == "rl-post-training" and "强化学习" not in tags:
                    tags.append("强化学习")

                cards.append(
                    {
                        "id": card_id,
                        "deck_track": s_key,
                        "deck_track_label": track_label,
                        "question": f"【{track_label} · 第 {order} 讲】{l_title}——核心原理与关键工程要点是什么？",
                        "answer": answer_md,
                        "key_insight": _clean_text(insight, 160),
                        "source_type": "curriculum",
                        "source_id": hid,
                        "source_title": l_title,
                        "source_url": f"/hotspots/{hid}",
                        "tags": tags[:4],
                        "difficulty": diff if diff in ("beginner", "intermediate", "advanced") else "intermediate",
                    }
                )
            else:
                # 兜底使用只读教学大纲，保证一至四期 20 条路径 236 讲体系完整可学
                l_title = _clean_text(lesson["title"], 160)
                goal = _clean_text(lesson.get("learning_goal") or "", 360)
                example = _clean_text(lesson.get("worked_example_spec") or "", 360)
                diff = str(lesson.get("difficulty_level") or "intermediate").strip()

                answer_parts = [f"**学习目标：** {goal}"] if goal else []
                if example:
                    answer_parts.append(f"**手算/推演走查：** {example}")
                tags = [t for t in (track_label, default_tag, f"第{order}讲") if t]
                if s_key == "rl-post-training" and "强化学习" not in tags:
                    tags.append("强化学习")

                cards.append(
                    {
                        "id": card_id,
                        "deck_track": s_key,
                        "deck_track_label": track_label,
                        "question": f"【{track_label} · 第 {order} 讲】{l_title}——核心原理与推演过程是什么？",
                        "answer": "\n\n".join(answer_parts) or l_title,
                        "key_insight": _first_sentence(goal) or l_title,
                        "source_type": "curriculum",
                        "source_id": None,
                        "source_title": l_title,
                        "source_url": "/constellation",
                        "tags": tags[:4],
                        "difficulty": diff if diff in ("beginner", "intermediate", "advanced") else "intermediate",
                    }
                )
            curriculum_card_count += 1

    # 补充任何不在预定义 236 讲槽位中的已发布专栏 HotTopic
    for pub in extra_published:
        hid = int(pub.id)
        s_key = (pub.series_key or "curriculum-extra").strip()
        card_id = f"curriculum:{s_key}:h{hid}"
        if card_id in seen_curr_ids:
            continue
        seen_curr_ids.add(card_id)
        l_title = _clean_text(pub.title, 160)
        points = _extract_key_points(pub.key_points_json, limit=5)
        pub_summary = _clean_text(pub.summary or "", 420)
        if not points and not pub_summary:
            continue
        track_label = _TRACK_SHORT_LABELS.get(s_key, _clean_text(pub.series_title or s_key, 40))
        answer_parts = []
        if pub_summary:
            answer_parts.append(pub_summary)
        if points:
            answer_parts.append("**核心要点：**\n" + "\n".join(f"- {pt}" for pt in points))
        tags = [t for t in (track_label, (pub.topic_tag or "").strip()) if t]
        cards.append(
            {
                "id": card_id,
                "deck_track": s_key,
                "deck_track_label": track_label,
                "question": f"【{track_label}】{l_title}——核心技术结论与要点是什么？",
                "answer": "\n\n".join(answer_parts),
                "key_insight": _clean_text(points[0] if points else _first_sentence(pub_summary), 160),
                "source_type": "curriculum",
                "source_id": hid,
                "source_title": l_title,
                "source_url": f"/hotspots/{hid}",
                "tags": tags[:4],
                "difficulty": "intermediate",
            }
        )
        curriculum_card_count += 1

    # 4. 高分已发布非专栏 HotTopic 提炼（单条轻量标量 SQL，review_score >= 90，每条核心主线至多 35 张）
    hotspot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.difficulty_level,
                HotTopic.review_score,
                HotTopic.heat_score,
                HotTopic.key_points_json,
            )
            .where(
                HotTopic.status == "published",
                or_(HotTopic.series_key.is_(None), HotTopic.series_key == ""),
                HotTopic.review_score >= _HOTSPOT_MIN_REVIEW_SCORE,
            )
            .order_by(
                HotTopic.review_score.desc(),
                HotTopic.heat_score.desc(),
                HotTopic.id.desc(),
            )
            .limit(_HOTSPOT_QUERY_LIMIT)
        )
    ).all()

    hotspot_card_count = 0
    hotspot_per_track: Dict[str, int] = {t: 0 for t in _CORE_HOTSPOT_TRACKS}
    seen_hotspot_ids: Set[int] = set()

    for row in hotspot_rows:
        if all(cnt >= _HOTSPOT_PER_TRACK_CAP for cnt in hotspot_per_track.values()):
            break
        hid = int(row.id)
        if hid in seen_hotspot_ids:
            continue
        h_title = _clean_text(row.title, 160)
        if not h_title:
            continue
        points = _extract_key_points(row.key_points_json, limit=5)
        pub_summary = _clean_text(row.summary or "", 420)
        if not points and not pub_summary:
            continue

        mapped_track = _classify_hotspot_to_core_track(
            title=h_title,
            summary=pub_summary,
            topic_tag=row.topic_tag,
            primary_category=row.primary_category,
        )
        if hotspot_per_track[mapped_track] >= _HOTSPOT_PER_TRACK_CAP:
            continue

        seen_hotspot_ids.add(hid)
        hotspot_per_track[mapped_track] += 1
        track_label = _TRACK_SHORT_LABELS[mapped_track]
        diff = (row.difficulty_level or "intermediate").strip()
        t_tag = (row.topic_tag or "").strip()

        answer_parts = []
        if pub_summary:
            answer_parts.append(pub_summary)
        if points:
            answer_parts.append("**核心要点：**\n" + "\n".join(f"- {pt}" for pt in points))

        tags: List[str] = []
        for candidate_tag in (track_label, t_tag, "前沿精读"):
            if candidate_tag and candidate_tag not in tags:
                tags.append(candidate_tag)
        if mapped_track == "rl-post-training" and "强化学习" not in tags:
            tags.append("强化学习")

        cards.append(
            {
                "id": f"hotspot:{hid}",
                "deck_track": mapped_track,
                "deck_track_label": track_label,
                "question": f"【{track_label} · 精读】{h_title}——核心方法、创新点与工程结论是什么？",
                "answer": "\n\n".join(answer_parts),
                "key_insight": _clean_text(points[0] if points else _first_sentence(pub_summary), 160),
                "source_type": "curriculum",
                "source_id": hid,
                "source_title": h_title,
                "source_url": f"/hotspots/{hid}",
                "tags": tags[:4],
                "difficulty": diff if diff in ("beginner", "intermediate", "advanced") else "intermediate",
            }
        )
        hotspot_card_count += 1

    # 汇总各卡组计数
    track_counts: Dict[str, int] = {}
    for c in cards:
        k = str(c["deck_track"])
        track_counts[k] = track_counts.get(k, 0) + 1

    tracks = []
    for k in _TRACK_ORDER:
        if k in track_counts:
            tracks.append(
                {
                    "key": k,
                    "label": _TRACK_SHORT_LABELS.get(k, k),
                    "count": track_counts[k],
                }
            )
    for k, cnt in track_counts.items():
        if k not in _TRACK_ORDER:
            tracks.append({"key": k, "label": _TRACK_SHORT_LABELS.get(k, k), "count": cnt})

    return {
        "cards": cards,
        "tracks": tracks,
        "stats": {
            "total": len(cards),
            "foundations": len(FOUNDATION_CARDS),
            "articles": article_card_count,
            "curriculum": curriculum_card_count,
            "hotspots": hotspot_card_count,
        },
        "generated_at": datetime.now(_CST).isoformat(),
    }


@router.get("/cards")
async def get_deck_cards(
    request: Request,
    track: Optional[str] = Query(default=None, max_length=64, description="按卡组 track 筛选"),
    source_type: Optional[str] = Query(default=None, max_length=32, description="按来源类型筛选: foundation/article/curriculum"),
    limit: Optional[int] = Query(default=None, ge=1, le=800, description="最多返回卡片数"),
    db: AsyncSession = Depends(get_db),
):
    """纯只读动态提炼全站 SM-2 间隔重复知识闪卡（LocalVersionedBytesCache + Weak ETag/304，全量与筛选分桶均零 DB/零重复序列化直出）。"""
    clean_track = _canonicalize_deck_track(track)
    clean_source = (source_type or "").strip().lower()
    is_unfiltered = not clean_track and not clean_source and limit is None
    cache_key = _build_deck_cards_cache_key(
        track=clean_track,
        source_type=clean_source,
        limit=limit,
    )

    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_deck_response(request, hit[0], hit[1])

    if is_unfiltered:
        payload = await build_deck_cards_payload(db)
        raw_bytes, etag = await cache_set_bytes(_DECK_CACHE_KEY, payload, ttl=_DECK_CACHE_TTL)
        return _build_public_deck_response(request, raw_bytes, etag)

    payload = await _get_or_load_all_deck_payload(db)
    filtered_cards = payload["cards"]
    if clean_track:
        if clean_track == "rl":
            filtered_cards = [
                c
                for c in filtered_cards
                if c.get("deck_track") == "rl-post-training"
                or "强化学习" in (c.get("tags") or [])
            ]
        else:
            filtered_cards = [c for c in filtered_cards if c.get("deck_track") == clean_track]
    if clean_source:
        filtered_cards = [c for c in filtered_cards if c.get("source_type") == clean_source]
    if limit is not None:
        filtered_cards = filtered_cards[:limit]

    filtered_payload = {
        "cards": filtered_cards,
        "tracks": payload["tracks"],
        "stats": {
            **payload["stats"],
            "returned": len(filtered_cards),
        },
        "generated_at": payload["generated_at"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, filtered_payload, ttl=_DECK_CACHE_TTL)
    return _build_public_deck_response(request, raw_bytes, etag)
