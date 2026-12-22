#!/usr/bin/env python3
"""四源融合大模型基准快照同步引擎（纯 Python 3 标准库，零外部依赖）。

从以下四个独立可降级（fail-soft）数据源融合最新 2026-12 模型评分、定价与推理吞吐，
原子写入 `/data/blog/data/benchmarks/live_snapshot.json`，供 FastAPI `/api/v1/benchmarks/matrix`
纯本地只读加载（FastAPI 进程内零出网 HTTP 请求）：

  1) AIHOT 本地静态榜单 JSON（AIHOT_LEADERBOARD_JSON，默认 /var/www/blog/dist/data/ai-leaderboard.json）
  2) OpenRouter Models API（GET https://openrouter.ai/api/v1/models，免密钥）
  3) OpenRouter Benchmarks API（GET https://openrouter.ai/api/v1/benchmarks，可选 OPENROUTER_API_KEY）
  4) Artificial Analysis Free API v2（GET https://artificialanalysis.ai/api/v2/language/models/free，可选 AA_API_KEY）

安全红线：
  - 严禁硬编码任何 API 密钥或服务器 IP，密钥仅从环境变量读取；
  - 任一上游超时/报错/缺密钥均独立降级，不影响其余源与原子落盘。
"""

from __future__ import annotations

from datetime import datetime, timezone
import gzip
import json
import os
from pathlib import Path
import re
import sys
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
import urllib.error
import urllib.request

DEFAULT_AIHOT_JSON = "/var/www/blog/dist/data/ai-leaderboard.json"
DEFAULT_SNAPSHOT_OUT = "/data/blog/data/benchmarks/live_snapshot.json"

OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
OPENROUTER_BENCHMARKS_URL = "https://openrouter.ai/api/v1/benchmarks"
AA_FREE_MODELS_URL = "https://artificialanalysis.ai/api/v2/language/models/free"

AA_INDEX_VERSION = "5.1"
AA_MAX_PAGES = 6
AA_PAGE_SIZE = 200
MAX_AUTO_ADMITTED = 5
HTTP_TIMEOUT_SECONDS = 25
USER_AGENT = "qianxi-blog-benchmarks-sync/2.0 (+https://blog.qianxi7988.me)"

# AA v5.1 (~20-65) -> AIHOT (~58-78) 线性刻度校准参数与护栏
AA_CAL_DEFAULT_SLOPE = 0.42
AA_CAL_DEFAULT_INTERCEPT = 51.5
AA_CAL_MIN_SLOPE = 0.20
AA_CAL_MAX_SLOPE = 0.85
AA_CAL_MIN_SCORE = 40.0
AA_CAL_MAX_SCORE = 95.0

# ---------------------------------------------------------------------------
# 36 个规范策划模型 ID（与 backend/app/api/v1/benchmarks.py & frontend 完全一致）
# ---------------------------------------------------------------------------
CURATED_FRONTIER_IDS: Tuple[str, ...] = (
    "claude-opus-5-6",
    "claude-fable-5-2",
    "gpt-6-3-astra",
    "claude-sonnet-5-6",
    "gemini-4-neon",
    "gemini-4-carbon",
    "gemini-helium",
    "claude-opus-5-5",
    "gpt-6-2-sol",
    "claude-sonnet-5-5",
    "gemini-4-hydrogen",
    "gpt-6-1-terra",
    "qwen4-max",
    "minimax-m4",
)

CURATED_OPEN_LARGE_IDS: Tuple[str, ...] = (
    "deepseek-v4-1-flash",
    "deepseek-v4-pro",
    "kimi-k3-1-pro",
    "glm-5-4",
    "glm-5-3",
    "qwen3-8-235b-a22b",
    "llama-4-maverick",
    "muse-glimmer-1-5",
    "mistral-large-4",
    "nemotron-3-ultra",
    "hy-4-preview",
    "mimo-v2-6-pro",
)

CURATED_SMALL_EDGE_IDS: Tuple[str, ...] = (
    "qwen4-35b-a3b",
    "qwen3-8-27b",
    "qwen3-8-flash-next",
    "mistral-5-flash",
    "gemma-4-31b",
    "gemma-4-26b-a4b",
    "gemma-4-12b",
    "gemma-4-e4b",
    "glm-5-3-flash",
    "llama-4-scout",
)

ALL_CURATED_IDS = frozenset(
    CURATED_FRONTIER_IDS + CURATED_OPEN_LARGE_IDS + CURATED_SMALL_EDGE_IDS
)

# 别名映射：规范化后的 slug -> 36 个 canonical_model_id 之一
_CANONICAL_ALIAS_GROUPS: Dict[str, Tuple[str, ...]] = {
    "claude-opus-5-6": (
        "claude-opus-5-6",
        "claude-5-6-opus",
        "claude-opus-5-6-thinking",
        "claude-opus-5-6-adaptive",
    ),
    "claude-fable-5-2": (
        "claude-fable-5-2",
        "claude-5-2-fable",
        "fable-5-2",
    ),
    "gpt-6-3-astra": (
        "gpt-6-3-astra",
        "gpt-6-3",
        "gpt-6-3-pro",
        "gpt-6-3-codex",
        "astra-6-3",
    ),
    "claude-sonnet-5-6": (
        "claude-sonnet-5-6",
        "claude-5-6-sonnet",
        "claude-sonnet-5-6-thinking",
    ),
    "gemini-4-neon": (
        "gemini-4-neon",
        "gemini-4-0-neon",
        "gemini-4-pro-neon",
        "gemini-4-pro",
    ),
    "gemini-4-carbon": (
        "gemini-4-carbon",
        "gemini-4-0-carbon",
        "gemini-4-flash-carbon",
    ),
    "gemini-helium": (
        "gemini-helium",
        "gemini-4-helium",
        "gemini-helium-1",
    ),
    "claude-opus-5-5": (
        "claude-opus-5-5",
        "claude-5-5-opus",
    ),
    "gpt-6-2-sol": (
        "gpt-6-2-sol",
        "gpt-6-2",
        "gpt-6-2-pro",
    ),
    "claude-sonnet-5-5": (
        "claude-sonnet-5-5",
        "claude-5-5-sonnet",
    ),
    "gemini-4-hydrogen": (
        "gemini-4-hydrogen",
        "gemini-4-0-hydrogen",
        "gemini-4-flash-hydrogen",
        "gemini-4-flash-lite",
    ),
    "gpt-6-1-terra": (
        "gpt-6-1-terra",
        "gpt-6-1",
    ),
    "qwen4-max": (
        "qwen4-max",
        "qwen-4-max",
        "qwen4-0-max",
        "qwen-4-0-max",
    ),
    "minimax-m4": (
        "minimax-m4",
        "minimax-m4-pro",
        "minimax-m4-01",
    ),
    "deepseek-v4-1-flash": (
        "deepseek-v4-1-flash",
        "deepseek-v4-1",
        "deepseek-v4-1-1214",
        "deepseek-chat-v4-1",
    ),
    "deepseek-v4-pro": (
        "deepseek-v4-pro",
        "deepseek-v4-0-pro",
        "deepseek-v4-reasoner",
        "deepseek-v4",
    ),
    "kimi-k3-1-pro": (
        "kimi-k3-1-pro",
        "kimi-k3-1",
        "kimi-k3-pro",
        "moonshot-kimi-k3-1",
        "moonshot-kimi-k3-1-pro",
    ),
    "glm-5-4": (
        "glm-5-4",
        "glm-5-4-plus",
        "glm-5-4-pro",
        "z-ai-glm-5-4",
    ),
    "glm-5-3": (
        "glm-5-3",
        "glm-5-3-plus",
        "glm-5-3-pro",
    ),
    "glm-5-3-flash": (
        "glm-5-3-flash",
        "glm-5-3-air",
        "glm-5-3-lite",
    ),
    "qwen3-8-235b-a22b": (
        "qwen3-8-235b-a22b",
        "qwen-3-8-235b-a22b",
        "qwen3-8-235b",
        "qwen-3-8-235b",
    ),
    "llama-4-maverick": (
        "llama-4-maverick",
        "llama-4-maverick-17b-128e",
        "llama-4-maverick-400b-a17b",
    ),
    "muse-glimmer-1-5": (
        "muse-glimmer-1-5",
        "muse-glimmer-1-5-pro",
        "glimmer-1-5",
    ),
    "mistral-large-4": (
        "mistral-large-4",
        "mistral-large-4-0",
        "mistral-large-2611",
    ),
    "nemotron-3-ultra": (
        "nemotron-3-ultra",
        "nemotron-3-ultra-253b",
        "llama-3-1-nemotron-ultra-253b",
        "nemotron-ultra-3",
    ),
    "hy-4-preview": (
        "hy-4-preview",
        "hunyuan-4-preview",
        "hunyuan-4",
        "tencent-hy-4",
        "tencent-hunyuan-4",
    ),
    "mimo-v2-6-pro": (
        "mimo-v2-6-pro",
        "mimo-v2-6",
        "xiaomi-mimo-v2-6-pro",
        "xiaomi-mimo-v2-6",
    ),
    "qwen4-35b-a3b": (
        "qwen4-35b-a3b",
        "qwen-4-35b-a3b",
        "qwen4-35b",
        "qwen-4-35b",
    ),
    "qwen3-8-27b": (
        "qwen3-8-27b",
        "qwen-3-8-27b",
    ),
    "qwen3-8-flash-next": (
        "qwen3-8-flash-next",
        "qwen-3-8-flash-next",
        "qwen3-8-flash",
    ),
    "mistral-5-flash": (
        "mistral-5-flash",
        "mistral-small-5-flash",
        "ministral-5-flash",
    ),
    "gemma-4-31b": (
        "gemma-4-31b",
        "gemma-4-31b-it",
    ),
    "gemma-4-26b-a4b": (
        "gemma-4-26b-a4b",
        "gemma-4-26b-a4b-it",
        "gemma-4-26b",
    ),
    "gemma-4-12b": (
        "gemma-4-12b",
        "gemma-4-12b-it",
    ),
    "gemma-4-e4b": (
        "gemma-4-e4b",
        "gemma-4-e4b-it",
        "gemma-4-4b",
    ),
    "llama-4-scout": (
        "llama-4-scout",
        "llama-4-scout-17b-16e",
        "llama-4-scout-109b-a17b",
    ),
}

ALIAS_TO_CANONICAL: Dict[str, str] = {}
for _cid, _aliases in _CANONICAL_ALIAS_GROUPS.items():
    ALIAS_TO_CANONICAL[_cid] = _cid
    for _al in _aliases:
        ALIAS_TO_CANONICAL[_al] = _cid

# 努力度 / 思考档次权重（同基座多 slug 冲突时优先取高分，分同取高 effort）
_EFFORT_RANK: Dict[str, int] = {
    "max": 6,
    "xhigh": 5,
    "extra-high": 5,
    "high": 4,
    "medium": 3,
    "med": 3,
    "low": 2,
    "minimal": 1,
    "non-reasoning": 0,
    "no-thinking": 0,
}

_STRIP_VARIANT_RE = re.compile(
    r"(?:-(?:20\d{2}-?\d{2}-?\d{2}|20\d{2}-?\d{2}|\d{4}|\d{8}|"
    r"extra-high|xhigh|high|medium|med|low|minimal|max|"
    r"non-reasoning|no-thinking|reasoning|thinking|adaptive|"
    r"instruct|chat|it|fp8|bf16|free|beta|exp|experimental|latest))+$"
)

_OPEN_WEIGHT_HINTS = (
    "deepseek",
    "qwen3",
    "qwen4-35b",
    "llama",
    "gemma",
    "glm-5",
    "kimi",
    "mistral",
    "nemotron",
    "hunyuan",
    "hy-4",
    "mimo",
    "muse",
    "olmo",
    "phi-",
    "yi-",
    "internlm",
    "baichuan",
    "step-open",
    "open",
)

_CLOSED_MODEL_HINTS = (
    "claude",
    "gpt-",
    "o1",
    "o3",
    "o4",
    "gemini-",
    "qwen4-max",
    "qwen-max",
    "minimax-m4",
    "grok-",
    "nova-",
    "sonar-",
)


def _safe_float(value: Any) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v != v:  # NaN
        return None
    return v


def _safe_int(value: Any) -> Optional[int]:
    v = _safe_float(value)
    if v is None:
        return None
    return int(round(v))


def normalize_slug(raw: str) -> str:
    """将上游任意模型 slug / OpenRouter ID / 展示名归一为小写连字符形式。"""
    text = (raw or "").strip().lower()
    if not text:
        return ""
    # 去掉 OpenRouter provider 前缀（如 anthropic/claude-opus-5.6）
    if "/" in text:
        text = text.rsplit("/", 1)[-1]
    # 去掉 :free / :thinking 等后缀
    if ":" in text:
        text = text.split(":", 1)[0]
    # 去掉括号内说明，如 "Claude Opus 5.6 (High)" -> "claude opus 5.6 high"
    text = text.replace("(", " ").replace(")", " ")
    text = re.sub(r"[._\s]+", "-", text)
    text = re.sub(r"[^a-z0-9-]+", "-", text)
    text = re.sub(r"-{2,}", "-", text).strip("-")
    return text


def detect_effort_rank(raw: str) -> int:
    norm = normalize_slug(raw)
    for token, rank in _EFFORT_RANK.items():
        if norm.endswith(f"-{token}") or f"-{token}-" in norm:
            return rank
    if norm.endswith("-thinking") or norm.endswith("-reasoning"):
        return 3
    return 2


def strip_variant_suffixes(norm_slug: str) -> str:
    """剥离日期快照、effort 档次与部署后缀，便于别名归并和去重。"""
    cleaned = norm_slug
    for _ in range(4):
        nxt = _STRIP_VARIANT_RE.sub("", cleaned).strip("-")
        if not nxt or nxt == cleaned:
            break
        cleaned = nxt
    return cleaned


def resolve_canonical_id(slug_or_name: str, alt_name: str = "") -> Optional[str]:
    """将 AIHOT / OpenRouter / AA 的 slug 或名称映射到 36 个规范策划 ID 之一。"""
    candidates: List[str] = []
    for raw in (slug_or_name, alt_name):
        norm = normalize_slug(raw)
        if not norm:
            continue
        candidates.append(norm)
        stripped = strip_variant_suffixes(norm)
        if stripped and stripped != norm:
            candidates.append(stripped)
        # 去掉 -preview 后再查一次（先查原串，保证 hy-4-preview 精确命中）
        if stripped.endswith("-preview"):
            no_prev = stripped[: -len("-preview")].strip("-")
            if no_prev:
                candidates.append(no_prev)

    for cand in candidates:
        hit = ALIAS_TO_CANONICAL.get(cand)
        if hit:
            return hit

    # 长的规范别名前缀兜底（例如 "claude-opus-5-6-v2-adaptive" -> "claude-opus-5-6"）
    # 按别名长度降序匹配，避免 glm-5-3 误吃 glm-5-3-flash
    sorted_aliases = sorted(ALIAS_TO_CANONICAL.items(), key=lambda kv: len(kv[0]), reverse=True)
    for cand in candidates:
        for alias, cid in sorted_aliases:
            if len(alias) < 6:
                continue
            if cand.startswith(alias + "-"):
                # 防止非 flash 变体误匹配或 flash 被基础模型吞掉
                if cid == "glm-5-3" and "flash" in cand:
                    continue
                return cid
    return None


_MINOR_VERSION_RE = re.compile(r"((?:^|-|[a-z])\d{1,2})-\d{1,2}(?=-|$)")


def base_family_dedup_key(slug: str, name: str = "") -> str:
    """为 auto_admitted 候选生成主线家族去重键，归并同主线旧点版本与日期快照。"""
    norm = normalize_slug(slug or name)
    stripped = strip_variant_suffixes(norm)
    stripped = re.sub(r"-(?:preview|v\d+)$", "", stripped).strip("-")
    # 折叠 major.minor 点版本（如 gpt-6-3-astra -> gpt-6-astra、claude-fable-5-2 -> claude-fable-5、
    # gpt-6-2-sol -> gpt-6-sol、claude-opus-5-6 -> claude-opus-5），保留主代际号
    for _ in range(2):
        nxt = _MINOR_VERSION_RE.sub(r"\1", stripped).strip("-")
        if not nxt or nxt == stripped:
            break
        stripped = nxt
    return stripped or norm


_base_family_key = base_family_dedup_key


def infer_family(slug: str, provider: str = "") -> str:
    hay = f"{normalize_slug(slug)} {(provider or '').lower()}"
    checks = (
        ("deepseek", ("deepseek",)),
        ("claude", ("claude", "anthropic")),
        ("openai", ("gpt-", "openai", "o3", "o4-")),
        ("gemini", ("gemini",)),
        ("gemma", ("gemma",)),
        ("qwen", ("qwen", "qwq", "alibaba", "通义")),
        ("llama", ("llama", "meta")),
        ("mistral", ("mistral", "codestral", "ministral", "devstral")),
        ("glm", ("glm-", "chatglm", "zhipu", "z-ai", "智谱")),
        ("kimi", ("kimi", "moonshot", "月之暗面")),
        ("minimax", ("minimax",)),
        ("nvidia", ("nemotron", "nvidia")),
        ("tencent", ("hunyuan", "hy-4", "tencent", "混元")),
        ("xiaomi", ("mimo", "xiaomi", "小米")),
        ("muse", ("muse", "glimmer")),
    )
    for fam, needles in checks:
        if any(n in hay for n in needles):
            return fam
    prov_norm = normalize_slug(provider)
    return prov_norm.split("-")[0] if prov_norm else "other"


def format_release_month(raw: Any) -> Optional[str]:
    if not raw:
        return None
    s = str(raw).strip()
    m = re.match(r"^(\d{4}-\d{2})", s)
    if m:
        return m.group(1)
    return None


def compute_blended_usd(in_usd: Optional[float], out_usd: Optional[float]) -> Optional[float]:
    if in_usd is None or out_usd is None:
        return None
    if in_usd < 0 or out_usd < 0:
        return None
    return round(0.75 * in_usd + 0.25 * out_usd, 4)


def _http_get_json(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    timeout: int = HTTP_TIMEOUT_SECONDS,
) -> Any:
    req_headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding", "").lower() == "gzip":
            raw = gzip.decompress(raw)
    return json.loads(raw.decode("utf-8", "replace"))


# ---------------------------------------------------------------------------
# Source A: AIHOT 本地 JSON
# ---------------------------------------------------------------------------
def load_aihot_json(path: Path) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("boards"), list):
            return data
    except Exception:
        return None
    return None


def parse_aihot_source(
    payload: Optional[Dict[str, Any]],
) -> Tuple[Optional[str], Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """解析 AIHOT 本地 JSON，返回 (aihot_updated_at, by_raw_slug, by_canonical_id)。"""
    if not payload:
        return None, {}, {}

    run = payload.get("run") if isinstance(payload.get("run"), dict) else {}
    aihot_updated_at = run.get("generatedAt") or payload.get("updatedAt")

    boards_by_key: Dict[str, Dict[str, Dict[str, Any]]] = {}
    for board in payload.get("boards") or []:
        if not isinstance(board, dict):
            continue
        bkey = str(board.get("key") or "").strip().lower()
        if not bkey:
            continue
        entry_map: Dict[str, Dict[str, Any]] = {}
        for entry in board.get("entries") or []:
            if not isinstance(entry, dict):
                continue
            slug = str(entry.get("slug") or "").strip()
            if not slug:
                continue
            entry_map[slug] = {
                "rank": _safe_int(entry.get("rank")),
                "score": _safe_float(entry.get("score")),
            }
        boards_by_key[bkey] = entry_map

    models_meta = payload.get("models") if isinstance(payload.get("models"), dict) else {}
    all_slugs = set(models_meta.keys())
    for emap in boards_by_key.values():
        all_slugs.update(emap.keys())

    by_slug: Dict[str, Dict[str, Any]] = {}
    for slug in all_slugs:
        meta = models_meta.get(slug) if isinstance(models_meta.get(slug), dict) else {}
        price = meta.get("price") if isinstance(meta.get("price"), dict) else {}
        access = meta.get("access") if isinstance(meta.get("access"), dict) else {}

        overall_entry = boards_by_key.get("overall", {}).get(slug, {})
        coding_entry = boards_by_key.get("coding", {}).get(slug, {})
        reasoning_entry = boards_by_key.get("reasoning", {}).get(slug, {})
        prof_entry = boards_by_key.get("professional", {}).get(slug, {})
        know_entry = boards_by_key.get("knowledge", {}).get(slug, {})

        overall = overall_entry.get("score")
        coding = coding_entry.get("score")
        reasoning = reasoning_entry.get("score")
        prof = prof_entry.get("score")
        know = know_entry.get("score")

        # agent_tooling 优先取 professional，其次 coding/knowledge 均值，再回退 knowledge
        agent_score: Optional[float] = prof
        if agent_score is None:
            parts = [v for v in (coding, know) if v is not None]
            if parts:
                agent_score = round(sum(parts) / len(parts), 2)

        scores: Dict[str, float] = {}
        if overall is not None:
            scores["overall"] = round(overall, 2)
        if coding is not None:
            scores["coding"] = round(coding, 2)
        if reasoning is not None:
            scores["math_reasoning"] = round(reasoning, 2)
        if agent_score is not None:
            scores["agent_tooling"] = round(agent_score, 2)

        in_usd = _safe_float(price.get("input"))
        out_usd = _safe_float(price.get("output"))
        cached_usd = _safe_float(price.get("cached"))
        in_cny = _safe_float(price.get("inputCny"))
        out_cny = _safe_float(price.get("outputCny"))

        currency = str(price.get("currency") or "USD").upper()
        if currency != "USD":
            # 若上游标价非 USD 且有 CNY，避免把 CNY 误当 USD
            in_usd = None
            out_usd = None
            cached_usd = None

        pricing: Dict[str, float] = {}
        if in_usd is not None and in_usd >= 0:
            pricing["input_per_m_usd"] = round(in_usd, 4)
        if out_usd is not None and out_usd >= 0:
            pricing["output_per_m_usd"] = round(out_usd, 4)
        if cached_usd is not None and cached_usd >= 0:
            pricing["cached_input_per_m_usd"] = round(cached_usd, 4)
        blended = compute_blended_usd(
            pricing.get("input_per_m_usd"), pricing.get("output_per_m_usd")
        )
        if blended is not None:
            pricing["blended_per_m_usd"] = blended
        if in_cny is not None and in_cny >= 0:
            pricing["input_per_m_cny"] = round(in_cny, 4)
        if out_cny is not None and out_cny >= 0:
            pricing["output_per_m_cny"] = round(out_cny, 4)

        ctx_tokens = _safe_int(meta.get("contextWindowTokens"))
        ctx_k = max(1, int(round(ctx_tokens / 1000.0))) if ctx_tokens and ctx_tokens > 0 else None

        by_slug[slug] = {
            "slug": slug,
            "name": str(meta.get("name") or slug),
            "provider": meta.get("provider"),
            "release_date": format_release_month(meta.get("releasedAt")),
            "context_window_k": ctx_k,
            "weights_url": access.get("weightsUrl"),
            "aihot_rank": overall_entry.get("rank"),
            "scores": scores,
            "pricing": pricing,
        }

    # 按规范 ID 归并，多变体取 overall 最高（次取 rank 靠前）
    by_canonical: Dict[str, Dict[str, Any]] = {}
    for slug, rec in by_slug.items():
        cid = resolve_canonical_id(slug, rec.get("name") or "")
        if not cid:
            continue
        prev = by_canonical.get(cid)
        if prev is None:
            by_canonical[cid] = rec
            continue
        cur_score = rec["scores"].get("overall", -1.0)
        prev_score = prev["scores"].get("overall", -1.0)
        cur_rank = rec.get("aihot_rank") or 9999
        prev_rank = prev.get("aihot_rank") or 9999
        if (cur_score, -cur_rank) > (prev_score, -prev_rank):
            by_canonical[cid] = rec

    return aihot_updated_at, by_slug, by_canonical


# ---------------------------------------------------------------------------
# Source B: OpenRouter Models API (免密钥)
# ---------------------------------------------------------------------------
def fetch_openrouter_models() -> Optional[Dict[str, Any]]:
    try:
        data = _http_get_json(OPENROUTER_MODELS_URL)
        if isinstance(data, dict) and isinstance(data.get("data"), list):
            return data
    except Exception:
        return None
    return None


def parse_openrouter_models(
    payload: Optional[Dict[str, Any]],
) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """解析 OpenRouter /api/v1/models，返回 (by_norm_slug, by_canonical_id)。"""
    if not payload or not isinstance(payload.get("data"), list):
        return {}, {}

    by_norm: Dict[str, Dict[str, Any]] = {}
    by_canonical: Dict[str, Dict[str, Any]] = {}

    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        raw_id = str(item.get("canonical_slug") or item.get("id") or "").strip()
        alt_id = str(item.get("id") or "").strip()
        name = str(item.get("name") or raw_id).strip()
        if not raw_id and not alt_id:
            continue

        hf_id = item.get("hugging_face_id")
        if isinstance(hf_id, str):
            hf_id = hf_id.strip() or None
        else:
            hf_id = None
        is_open = bool(hf_id) or bool(item.get("is_open_weight"))

        pr = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
        prompt_tok = _safe_float(pr.get("prompt"))
        comp_tok = _safe_float(pr.get("completion"))
        cache_tok = _safe_float(pr.get("input_cache_read"))

        pricing: Dict[str, float] = {}
        if prompt_tok is not None and prompt_tok >= 0:
            pricing["input_per_m_usd"] = round(prompt_tok * 1_000_000.0, 4)
        if comp_tok is not None and comp_tok >= 0:
            pricing["output_per_m_usd"] = round(comp_tok * 1_000_000.0, 4)
        if cache_tok is not None and cache_tok >= 0:
            pricing["cached_input_per_m_usd"] = round(cache_tok * 1_000_000.0, 4)
        blended = compute_blended_usd(
            pricing.get("input_per_m_usd"), pricing.get("output_per_m_usd")
        )
        if blended is not None:
            pricing["blended_per_m_usd"] = blended

        ctx_len = _safe_int(item.get("context_length"))
        ctx_k = max(1, int(round(ctx_len / 1000.0))) if ctx_len and ctx_len > 0 else None

        rec = {
            "id": alt_id or raw_id,
            "name": name,
            "is_open_weight": is_open,
            "hugging_face_id": hf_id,
            "context_window_k": ctx_k,
            "pricing": pricing,
        }

        for candidate in (raw_id, alt_id):
            n = normalize_slug(candidate)
            if n and n not in by_norm:
                by_norm[n] = rec

        cid = resolve_canonical_id(raw_id, alt_id) or resolve_canonical_id(name)
        if cid:
            prev = by_canonical.get(cid)
            # 优先保留非 :free 且带真实定价的条目
            if prev is None or (
                not alt_id.endswith(":free")
                and (prev.get("id", "").endswith(":free") or not prev["pricing"])
            ):
                by_canonical[cid] = rec

    return by_norm, by_canonical


# ---------------------------------------------------------------------------
# Source C: OpenRouter Benchmarks API (可选 OPENROUTER_API_KEY)
# ---------------------------------------------------------------------------
def fetch_openrouter_benchmarks(api_key: str) -> Optional[Dict[str, Any]]:
    if not api_key:
        return None
    try:
        data = _http_get_json(
            OPENROUTER_BENCHMARKS_URL,
            headers={"Authorization": f"Bearer {api_key}"},
        )
        if isinstance(data, dict) and isinstance(data.get("data"), list):
            return data
    except Exception:
        return None
    return None


def parse_openrouter_benchmarks(
    payload: Optional[Dict[str, Any]],
) -> Tuple[Optional[str], Dict[str, Dict[str, Any]]]:
    """解析 OpenRouter /api/v1/benchmarks，返回 (openrouter_as_of, by_canonical_id)。"""
    if not payload or not isinstance(payload.get("data"), list):
        return None, {}

    as_of = payload.get("as_of") or payload.get("updated_at")
    by_canonical: Dict[str, Dict[str, Any]] = {}

    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        src = str(item.get("source") or "").strip().lower()
        slug = str(item.get("model_id") or item.get("slug") or item.get("id") or "").strip()
        name = str(item.get("name") or item.get("model_name") or "").strip()
        cid = resolve_canonical_id(slug, name)
        if not cid:
            continue

        entry = by_canonical.setdefault(cid, {})
        metrics = item.get("metrics") if isinstance(item.get("metrics"), dict) else item

        if src == "artificial-analysis":
            ii = _safe_float(
                metrics.get("intelligence_index")
                if metrics.get("intelligence_index") is not None
                else item.get("intelligence_index")
            )
            cai = _safe_float(
                metrics.get("coding_agent_index")
                if metrics.get("coding_agent_index") is not None
                else item.get("coding_agent_index")
            )
            ei = _safe_float(
                metrics.get("engineering_index")
                if metrics.get("engineering_index") is not None
                else item.get("engineering_index")
            )
            if ii is not None and (
                entry.get("aa_intelligence_index") is None
                or ii > entry["aa_intelligence_index"]
            ):
                entry["aa_intelligence_index"] = round(ii, 2)
            if cai is not None and (
                entry.get("coding_agent_index") is None
                or cai > entry["coding_agent_index"]
            ):
                entry["coding_agent_index"] = round(cai, 2)
            if ei is not None and (
                entry.get("engineering_index") is None
                or ei > entry["engineering_index"]
            ):
                entry["engineering_index"] = round(ei, 2)

            pr = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
            in_usd = _safe_float(
                pr.get("input_per_m_usd")
                if pr.get("input_per_m_usd") is not None
                else pr.get("price_1m_input_tokens")
            )
            out_usd = _safe_float(
                pr.get("output_per_m_usd")
                if pr.get("output_per_m_usd") is not None
                else pr.get("price_1m_output_tokens")
            )
            if in_usd is not None and out_usd is not None:
                entry["pricing"] = {
                    "input_per_m_usd": round(in_usd, 4),
                    "output_per_m_usd": round(out_usd, 4),
                    "blended_per_m_usd": compute_blended_usd(in_usd, out_usd),
                }

        elif src == "openrouter":
            gpqa = _safe_float(
                metrics.get("gpqa_diamond")
                if metrics.get("gpqa_diamond") is not None
                else item.get("gpqa_diamond")
            )
            if gpqa is None and isinstance(metrics.get("benchmarks"), dict):
                gpqa = _safe_float(metrics["benchmarks"].get("gpqa_diamond"))
            if gpqa is not None:
                if 0.0 < gpqa <= 1.0:
                    gpqa = gpqa * 100.0
                if entry.get("gpqa_diamond") is None or gpqa > entry["gpqa_diamond"]:
                    entry["gpqa_diamond"] = round(gpqa, 2)

    return as_of, by_canonical


# ---------------------------------------------------------------------------
# Source D: Artificial Analysis Free API v2 (可选 AA_API_KEY)
# ---------------------------------------------------------------------------
def fetch_aa_models(api_key: str, max_pages: int = AA_MAX_PAGES) -> Optional[List[Dict[str, Any]]]:
    if not api_key:
        return None
    all_items: List[Dict[str, Any]] = []
    headers = {"x-api-key": api_key}
    for page in range(1, max(1, max_pages) + 1):
        url = f"{AA_FREE_MODELS_URL}?page={page}&page_size={AA_PAGE_SIZE}"
        try:
            resp = _http_get_json(url, headers=headers)
        except Exception:
            if page == 1:
                return None
            break
        if not isinstance(resp, dict):
            break
        rows = resp.get("data")
        if not isinstance(rows, list) or not rows:
            break
        all_items.extend(r for r in rows if isinstance(r, dict))
        pagination = resp.get("pagination") if isinstance(resp.get("pagination"), dict) else {}
        total_pages = _safe_int(pagination.get("total_pages")) or 1
        if page >= min(total_pages, max_pages):
            break
    return all_items if all_items else None


def parse_aa_models(
    items: Optional[Sequence[Dict[str, Any]]],
) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """解析 AA v2 模型列表，多 effort 变体按最高分（次按 effort 档次）择优。"""
    if not items:
        return {}, {}

    by_base_key: Dict[str, Dict[str, Any]] = {}
    by_canonical: Dict[str, Dict[str, Any]] = {}

    for item in items:
        if not isinstance(item, dict):
            continue
        slug = str(item.get("slug") or item.get("id") or "").strip()
        name = str(item.get("name") or slug).strip()
        if not slug and not name:
            continue

        evals = item.get("evaluations") if isinstance(item.get("evaluations"), dict) else {}
        ii = _safe_float(evals.get("artificial_analysis_intelligence_index"))
        coding_idx = _safe_float(
            evals.get("artificial_analysis_coding_index")
            if evals.get("artificial_analysis_coding_index") is not None
            else evals.get("coding_agent_index")
        )
        math_idx = _safe_float(evals.get("artificial_analysis_math_index"))

        pr = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
        in_usd = _safe_float(pr.get("price_1m_input_tokens"))
        out_usd = _safe_float(pr.get("price_1m_output_tokens"))
        cached_usd = _safe_float(pr.get("price_1m_cache_hit_tokens"))
        pricing: Dict[str, float] = {}
        if in_usd is not None and in_usd >= 0:
            pricing["input_per_m_usd"] = round(in_usd, 4)
        if out_usd is not None and out_usd >= 0:
            pricing["output_per_m_usd"] = round(out_usd, 4)
        if cached_usd is not None and cached_usd >= 0:
            pricing["cached_input_per_m_usd"] = round(cached_usd, 4)
        blended = compute_blended_usd(
            pricing.get("input_per_m_usd"), pricing.get("output_per_m_usd")
        )
        if blended is not None:
            pricing["blended_per_m_usd"] = blended

        perf = item.get("performance_v3") if isinstance(item.get("performance_v3"), dict) else {}
        output_tps = _safe_float(perf.get("mean_output_tokens_per_second"))
        ttft_sec = _safe_float(perf.get("mean_time_to_first_token_seconds"))
        ttft_ms = round(ttft_sec * 1000.0, 1) if ttft_sec is not None and ttft_sec >= 0 else None

        effort_rank = detect_effort_rank(slug or name)
        rec = {
            "slug": slug,
            "name": name,
            "aa_intelligence_index": round(ii, 2) if ii is not None else None,
            "coding_agent_index": round(coding_idx, 2) if coding_idx is not None else None,
            "math_index": round(math_idx, 2) if math_idx is not None else None,
            "pricing": pricing,
            "output_tps": round(output_tps, 1) if output_tps is not None and output_tps > 0 else None,
            "ttft_ms": ttft_ms,
            "effort_rank": effort_rank,
        }

        def _is_better(cand: Dict[str, Any], prev: Dict[str, Any]) -> bool:
            c_score = cand["aa_intelligence_index"] if cand["aa_intelligence_index"] is not None else -1.0
            p_score = prev["aa_intelligence_index"] if prev["aa_intelligence_index"] is not None else -1.0
            return (c_score, cand["effort_rank"]) > (p_score, prev["effort_rank"])

        bkey = base_family_dedup_key(slug, name)
        if bkey and (bkey not in by_base_key or _is_better(rec, by_base_key[bkey])):
            by_base_key[bkey] = rec

        cid = resolve_canonical_id(slug, name)
        if cid and (cid not in by_canonical or _is_better(rec, by_canonical[cid])):
            by_canonical[cid] = rec

    return by_base_key, by_canonical


# ---------------------------------------------------------------------------
# 四源融合 & 自动准入引擎
# ---------------------------------------------------------------------------
def _is_open_candidate(
    slug: str,
    aihot_rec: Dict[str, Any],
    or_rec: Optional[Dict[str, Any]],
) -> bool:
    if aihot_rec.get("weights_url"):
        return True
    if or_rec and (or_rec.get("is_open_weight") or or_rec.get("hugging_face_id")):
        return True
    norm = normalize_slug(slug)
    if any(h in norm for h in _CLOSED_MODEL_HINTS):
        return False
    return any(h in norm for h in _OPEN_WEIGHT_HINTS)


def _merge_pricing(
    aihot_pr: Optional[Dict[str, float]],
    aa_pr: Optional[Dict[str, float]],
    or_models_pr: Optional[Dict[str, float]],
    or_bench_pr: Optional[Dict[str, float]],
) -> Dict[str, float]:
    merged: Dict[str, float] = {}
    # USD 优先级：AA v2 > AIHOT > OpenRouter Benchmarks > OpenRouter Models
    for src in (or_models_pr, or_bench_pr, aihot_pr, aa_pr):
        if not src:
            continue
        for k in ("input_per_m_usd", "output_per_m_usd", "cached_input_per_m_usd"):
            val = src.get(k)
            if val is not None and val >= 0:
                merged[k] = round(float(val), 4)
    # CNY 价格来自 AIHOT
    if aihot_pr:
        for k in ("input_per_m_cny", "output_per_m_cny"):
            val = aihot_pr.get(k)
            if val is not None and val >= 0:
                merged[k] = round(float(val), 4)
    blended = compute_blended_usd(
        merged.get("input_per_m_usd"), merged.get("output_per_m_usd")
    )
    if blended is not None:
        merged["blended_per_m_usd"] = blended
    return merged


def fit_aa_calibration(
    aihot_by_cid: Dict[str, Dict[str, Any]],
    aa_by_cid: Dict[str, Dict[str, Any]],
    or_bench_by_cid: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Tuple[float, float, int]:
    """用策划模型中同时具备 AIHOT overall 与 AA intelligence_index 的交集拟合线性校准 y = a*x + b。

    当重叠样本 < 3 或方差退化时，回退至安全默认系数 (0.42, 51.5)；斜率钳位在 [0.20, 0.85]。
    """
    or_map = or_bench_by_cid or {}
    pairs: List[Tuple[float, float]] = []
    for cid in sorted(aihot_by_cid.keys()):
        aihot_overall = (aihot_by_cid[cid].get("scores") or {}).get("overall")
        if aihot_overall is None:
            continue
        aa_ii = (aa_by_cid.get(cid) or {}).get("aa_intelligence_index")
        if aa_ii is None:
            aa_ii = (or_map.get(cid) or {}).get("aa_intelligence_index")
        if aa_ii is None:
            continue
        pairs.append((float(aa_ii), float(aihot_overall)))

    n = len(pairs)
    if n < 3:
        return AA_CAL_DEFAULT_SLOPE, AA_CAL_DEFAULT_INTERCEPT, n

    mean_x = sum(x for x, _ in pairs) / n
    mean_y = sum(y for _, y in pairs) / n
    var_x = sum((x - mean_x) ** 2 for x, _ in pairs)
    if var_x < 1e-6:
        return AA_CAL_DEFAULT_SLOPE, AA_CAL_DEFAULT_INTERCEPT, n

    cov_xy = sum((x - mean_x) * (y - mean_y) for x, y in pairs)
    slope = max(AA_CAL_MIN_SLOPE, min(AA_CAL_MAX_SLOPE, cov_xy / var_x))
    intercept = mean_y - slope * mean_x
    return slope, intercept, n


def calibrate_aa_score(aa_val: float, slope: float, intercept: float) -> float:
    """将 AA 刻度分值线性映射至 AIHOT 统一刻度并钳位至 [40.0, 95.0]。"""
    return max(AA_CAL_MIN_SCORE, min(AA_CAL_MAX_SCORE, slope * aa_val + intercept))


def _fuse_scores(
    aihot_scores: Optional[Dict[str, float]],
    aa_rec: Optional[Dict[str, Any]],
    or_bench_rec: Optional[Dict[str, Any]],
    aa_cal: Tuple[float, float] = (AA_CAL_DEFAULT_SLOPE, AA_CAL_DEFAULT_INTERCEPT),
) -> Tuple[Dict[str, float], Optional[str], Optional[float], Optional[float]]:
    aihot_s = aihot_scores or {}
    slope, intercept = aa_cal
    aa_ii = (aa_rec or {}).get("aa_intelligence_index")
    if aa_ii is None and or_bench_rec:
        aa_ii = or_bench_rec.get("aa_intelligence_index")

    coding_agent_idx = (or_bench_rec or {}).get("coding_agent_index")
    if coding_agent_idx is None and aa_rec:
        coding_agent_idx = aa_rec.get("coding_agent_index")

    eng_idx = (or_bench_rec or {}).get("engineering_index")
    gpqa = (or_bench_rec or {}).get("gpqa_diamond")
    aa_math = (aa_rec or {}).get("math_index")

    has_aihot = bool(aihot_s.get("overall") is not None)
    has_aa = aa_ii is not None
    has_or = bool(gpqa is not None or coding_agent_idx is not None or eng_idx is not None)

    calibrated_aa = calibrate_aa_score(aa_ii, slope, intercept) if aa_ii is not None else None

    scores: Dict[str, float] = {}
    if has_aa and has_aihot:
        score_source: Optional[str] = "aa+aihot"
        assert calibrated_aa is not None
        scores["overall"] = round(0.70 * aihot_s["overall"] + 0.30 * calibrated_aa, 1)
    elif has_aihot:
        score_source = "aihot"
        scores["overall"] = round(aihot_s["overall"], 1)
    elif has_aa:
        score_source = "aa"
        assert calibrated_aa is not None
        scores["overall"] = round(calibrated_aa, 1)
    elif has_or:
        score_source = "openrouter"
        parts: List[float] = []
        if coding_agent_idx is not None:
            parts.append(calibrate_aa_score(coding_agent_idx, slope, intercept))
        if eng_idx is not None:
            parts.append(calibrate_aa_score(eng_idx, slope, intercept))
        if gpqa is not None:
            parts.append(gpqa)
        if parts:
            scores["overall"] = round(sum(parts) / len(parts), 1)
    else:
        score_source = None

    overall_anchor = scores.get("overall")

    def _calibrate_aa_subscore(sub_idx: Optional[float]) -> Optional[float]:
        if sub_idx is None:
            return None
        if overall_anchor is not None and aa_ii is not None:
            val = overall_anchor + slope * (sub_idx - aa_ii)
            return max(AA_CAL_MIN_SCORE, min(AA_CAL_MAX_SCORE, val))
        return calibrate_aa_score(sub_idx, slope, intercept)

    # coding（AIHOT 优先，缺失时按 coding_agent_index 相对 aa_ii 差值校准）
    cal_coding = _calibrate_aa_subscore(coding_agent_idx)
    if aihot_s.get("coding") is not None and cal_coding is not None:
        scores["coding"] = round(0.70 * aihot_s["coding"] + 0.30 * cal_coding, 1)
    elif aihot_s.get("coding") is not None:
        scores["coding"] = round(aihot_s["coding"], 1)
    elif cal_coding is not None:
        scores["coding"] = round(cal_coding, 1)
    elif has_aa and not has_aihot and overall_anchor is not None:
        scores["coding"] = overall_anchor

    # math_reasoning（aa_math 需经 AA 刻度校准；OpenRouter gpqa 本身已为 0-100 刻度）
    cal_math = _calibrate_aa_subscore(aa_math) if aa_math is not None else gpqa
    if aihot_s.get("math_reasoning") is not None and cal_math is not None:
        scores["math_reasoning"] = round(0.70 * aihot_s["math_reasoning"] + 0.30 * cal_math, 1)
    elif aihot_s.get("math_reasoning") is not None:
        scores["math_reasoning"] = round(aihot_s["math_reasoning"], 1)
    elif cal_math is not None:
        scores["math_reasoning"] = round(cal_math, 1)
    elif has_aa and not has_aihot and overall_anchor is not None:
        scores["math_reasoning"] = overall_anchor

    # agent_tooling（优先 engineering_index，其次 coding_agent_index，均按 AA 刻度差值校准）
    agent_aux = eng_idx if eng_idx is not None else coding_agent_idx
    cal_agent = _calibrate_aa_subscore(agent_aux)
    if aihot_s.get("agent_tooling") is not None and cal_agent is not None:
        scores["agent_tooling"] = round(0.70 * aihot_s["agent_tooling"] + 0.30 * cal_agent, 1)
    elif aihot_s.get("agent_tooling") is not None:
        scores["agent_tooling"] = round(aihot_s["agent_tooling"], 1)
    elif cal_agent is not None:
        scores["agent_tooling"] = round(cal_agent, 1)
    elif has_aa and not has_aihot and overall_anchor is not None:
        scores["agent_tooling"] = overall_anchor

    return scores, score_source, aa_ii, coding_agent_idx


def _build_auto_admitted(
    aihot_by_slug: Dict[str, Dict[str, Any]],
    or_by_norm: Dict[str, Dict[str, Any]],
    aa_by_base: Dict[str, Dict[str, Any]],
    aa_cal: Tuple[float, float] = (AA_CAL_DEFAULT_SLOPE, AA_CAL_DEFAULT_INTERCEPT),
    max_items: int = MAX_AUTO_ADMITTED,
) -> List[Dict[str, Any]]:
    """从 AIHOT 综合 Top 10 与开源 Top 5 中自动准入未收录的新晋旗舰/开源模型（按主线家族去重，上限 5 个）。"""
    ranked = [
        rec
        for rec in aihot_by_slug.values()
        if rec.get("aihot_rank") is not None and rec["scores"].get("overall") is not None
    ]
    ranked.sort(key=lambda r: (r["aihot_rank"], -r["scores"].get("overall", 0.0)))

    # 候选集：AIHOT Overall Top 10 + 开源去重 Top 5（同主线不同点版本/日期快照不重复占坑）
    candidates: List[Tuple[Dict[str, Any], bool]] = []
    open_families_seen: set[str] = set()
    for rec in ranked:
        slug = rec["slug"]
        name = rec.get("name") or slug
        or_rec = or_by_norm.get(normalize_slug(slug))
        is_open = _is_open_candidate(slug, rec, or_rec)
        in_overall_top10 = rec["aihot_rank"] <= 10
        in_open_top5 = False
        if is_open:
            cid = resolve_canonical_id(slug, name)
            open_key = base_family_dedup_key(cid) if cid else base_family_dedup_key(slug, name)
            if open_key and (open_key in open_families_seen or len(open_families_seen) < 5):
                open_families_seen.add(open_key)
                in_open_top5 = True
        if in_overall_top10 or in_open_top5:
            candidates.append((rec, is_open))

    admitted: List[Dict[str, Any]] = []
    # 预置全部已策划模型的主线家族键，拦截同主线旧点版本（如 gpt-6-astra / claude-fable-5-1）
    seen_families: set[str] = {base_family_dedup_key(cid) for cid in ALL_CURATED_IDS}
    used_ids: set[str] = set(ALL_CURATED_IDS)

    for rec, is_open in candidates:
        if len(admitted) >= max_items:
            break
        slug = rec["slug"]
        name = rec.get("name") or slug
        if resolve_canonical_id(slug, name) is not None:
            continue

        dedup_key = base_family_dedup_key(slug, name)
        if not dedup_key or dedup_key in seen_families:
            continue
        seen_families.add(dedup_key)

        model_id = normalize_slug(slug)
        if not model_id or model_id in used_ids:
            model_id = dedup_key
        if not model_id or model_id in used_ids:
            continue
        used_ids.add(model_id)

        or_rec = or_by_norm.get(normalize_slug(slug)) or or_by_norm.get(dedup_key)
        aa_rec = aa_by_base.get(dedup_key)

        scores, score_source, aa_ii, coding_agent_idx = _fuse_scores(
            rec.get("scores"), aa_rec, None, aa_cal=aa_cal
        )
        overall_val = scores.get("overall") or rec["scores"].get("overall") or 65.0
        full_scores = {
            "overall": round(float(overall_val), 1),
            "coding": round(float(scores.get("coding", overall_val)), 1),
            "math_reasoning": round(float(scores.get("math_reasoning", overall_val)), 1),
            "agent_tooling": round(float(scores.get("agent_tooling", overall_val)), 1),
        }

        pricing = _merge_pricing(
            rec.get("pricing"),
            (aa_rec or {}).get("pricing"),
            (or_rec or {}).get("pricing"),
            None,
        )
        if not pricing.get("blended_per_m_usd") or pricing["blended_per_m_usd"] <= 0:
            default_in, default_out = (0.30, 1.20) if is_open else (2.00, 10.00)
            pricing["input_per_m_usd"] = default_in
            pricing["output_per_m_usd"] = default_out
            pricing["blended_per_m_usd"] = compute_blended_usd(default_in, default_out) or 0.53

        provider = str(rec.get("provider") or "Independent")
        family = infer_family(slug, provider)
        ctx_k = rec.get("context_window_k") or (or_rec or {}).get("context_window_k") or 128
        release_date = rec.get("release_date") or datetime.now(timezone.utc).strftime("%Y-%m")
        rank = rec.get("aihot_rank")

        entry: Dict[str, Any] = {
            "id": model_id,
            "name": name,
            "family": family,
            "provider": provider,
            "release_date": release_date,
            "license_type": "open" if is_open else "closed",
            "license_label": "Open-Weights" if is_open else "Proprietary",
            "model_tier": "open-large" if is_open else "frontier",
            "architecture": "MoE",
            "total_params_b": 240.0 if is_open else None,
            "active_params_b": 24.0 if is_open else None,
            "attention_type": "GQA",
            "layers": 64 if is_open else None,
            "hidden_dim": 5120 if is_open else None,
            "num_heads": 64 if is_open else None,
            "kv_heads": 8 if is_open else None,
            "mla_latent_dim": 576 if is_open else None,
            "context_window_k": int(ctx_k),
            "scores": full_scores,
            "pricing": pricing,
            "fp8_vram_gb": 248.0 if is_open else None,
            "tags": ["AIHOT新晋", "自动准入", "Open-Weights" if is_open else "闭源新锐"],
            "highlight": f"AIHOT 综合榜第 #{rank} 新晋上榜模型（实测综合分 {full_scores['overall']}），已由自动准入引擎纳入帕累托实时对比。",
            "lab_preset_hint": "deepseek-v3" if is_open else None,
            "score_source": score_source or "aihot",
            "aa_intelligence_index": aa_ii,
            "coding_agent_index": coding_agent_idx,
            "output_tps": (aa_rec or {}).get("output_tps"),
            "ttft_ms": (aa_rec or {}).get("ttft_ms"),
            "aihot_rank": rank,
            "is_auto_admitted": True,
        }
        admitted.append(entry)

    return admitted


def build_snapshot(
    *,
    aihot_payload: Optional[Dict[str, Any]] = None,
    openrouter_models_payload: Optional[Dict[str, Any]] = None,
    openrouter_benchmarks_payload: Optional[Dict[str, Any]] = None,
    aa_items: Optional[Sequence[Dict[str, Any]]] = None,
    synced_at: Optional[str] = None,
) -> Dict[str, Any]:
    """纯函数：融合四路原始负载，产出 schema_version=2 实时基准快照。"""
    sources_active: List[str] = []

    aihot_updated_at, aihot_by_slug, aihot_by_cid = parse_aihot_source(aihot_payload)
    if aihot_by_slug:
        sources_active.append("aihot")

    or_by_norm, or_models_by_cid = parse_openrouter_models(openrouter_models_payload)
    if or_by_norm:
        sources_active.append("openrouter-models")

    or_as_of, or_bench_by_cid = parse_openrouter_benchmarks(openrouter_benchmarks_payload)
    if openrouter_benchmarks_payload and isinstance(openrouter_benchmarks_payload.get("data"), list):
        sources_active.append("openrouter-benchmarks")

    aa_by_base, aa_by_cid = parse_aa_models(aa_items)
    if aa_items:
        sources_active.append("artificial-analysis")

    cal_slope, cal_intercept, _cal_overlap = fit_aa_calibration(
        aihot_by_cid, aa_by_cid, or_bench_by_cid
    )
    aa_cal = (cal_slope, cal_intercept)

    overrides: Dict[str, Dict[str, Any]] = {}
    matched_cids = (
        set(aihot_by_cid.keys())
        | set(or_models_by_cid.keys())
        | set(or_bench_by_cid.keys())
        | set(aa_by_cid.keys())
    )

    for cid in sorted(matched_cids):
        aihot_rec = aihot_by_cid.get(cid)
        or_mod_rec = or_models_by_cid.get(cid)
        or_bench_rec = or_bench_by_cid.get(cid)
        aa_rec = aa_by_cid.get(cid)

        scores, score_source, aa_ii, coding_agent_idx = _fuse_scores(
            (aihot_rec or {}).get("scores"),
            aa_rec,
            or_bench_rec,
            aa_cal=aa_cal,
        )
        pricing = _merge_pricing(
            (aihot_rec or {}).get("pricing"),
            (aa_rec or {}).get("pricing"),
            (or_mod_rec or {}).get("pricing"),
            (or_bench_rec or {}).get("pricing"),
        )
        ctx_k = (aihot_rec or {}).get("context_window_k") or (or_mod_rec or {}).get("context_window_k")
        release_date = (aihot_rec or {}).get("release_date")
        output_tps = (aa_rec or {}).get("output_tps")
        ttft_ms = (aa_rec or {}).get("ttft_ms")
        aihot_rank = (aihot_rec or {}).get("aihot_rank")

        ov: Dict[str, Any] = {}
        if scores:
            ov["scores"] = scores
        if pricing:
            ov["pricing"] = pricing
        if ctx_k is not None:
            ov["context_window_k"] = int(ctx_k)
        if release_date:
            ov["release_date"] = release_date
        if output_tps is not None:
            ov["output_tps"] = output_tps
        if ttft_ms is not None:
            ov["ttft_ms"] = ttft_ms
        if aa_ii is not None:
            ov["aa_intelligence_index"] = aa_ii
        if coding_agent_idx is not None:
            ov["coding_agent_index"] = coding_agent_idx
        if aihot_rank is not None:
            ov["aihot_rank"] = aihot_rank
        if score_source:
            ov["score_source"] = score_source
        if or_mod_rec:
            if or_mod_rec.get("is_open_weight") is not None:
                ov["is_open_weight"] = bool(or_mod_rec["is_open_weight"])
            if or_mod_rec.get("hugging_face_id"):
                ov["hugging_face_id"] = or_mod_rec["hugging_face_id"]

        if ov:
            overrides[cid] = ov

    auto_admitted = _build_auto_admitted(
        aihot_by_slug, or_by_norm, aa_by_base, aa_cal=aa_cal
    )

    return {
        "schema_version": 2,
        "synced_at": synced_at or datetime.now(timezone.utc).isoformat(),
        "sources_active": sources_active,
        "aihot_updated_at": aihot_updated_at,
        "aa_index_version": AA_INDEX_VERSION if ("artificial-analysis" in sources_active or any(
            v.get("aa_intelligence_index") is not None for v in overrides.values()
        )) else None,
        "openrouter_as_of": or_as_of,
        "overrides": overrides,
        "auto_admitted": auto_admitted,
    }


def write_snapshot_atomic(out_path: Path, snapshot: Dict[str, Any]) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(out_path.suffix + ".tmp")
    raw = json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n"
    tmp_path.write_text(raw, encoding="utf-8")
    os.replace(tmp_path, out_path)
    try:
        os.chmod(out_path, 0o644)
    except OSError:
        pass


def run_sync() -> Dict[str, Any]:
    aihot_path = Path(os.environ.get("AIHOT_LEADERBOARD_JSON", DEFAULT_AIHOT_JSON))
    out_path = Path(os.environ.get("BENCHMARKS_SNAPSHOT_OUT", DEFAULT_SNAPSHOT_OUT))
    aa_key = os.environ.get("AA_API_KEY", "").strip()
    or_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    skip_net = os.environ.get("SYNC_SKIP_NETWORK", "").strip().lower() in ("1", "true", "yes")

    aihot_payload = load_aihot_json(aihot_path)
    or_models_payload = None if skip_net else fetch_openrouter_models()
    or_bench_payload = None if (skip_net or not or_key) else fetch_openrouter_benchmarks(or_key)
    aa_items = None if (skip_net or not aa_key) else fetch_aa_models(aa_key)

    snapshot = build_snapshot(
        aihot_payload=aihot_payload,
        openrouter_models_payload=or_models_payload,
        openrouter_benchmarks_payload=or_bench_payload,
        aa_items=aa_items,
    )
    write_snapshot_atomic(out_path, snapshot)
    return snapshot


def main() -> int:
    snapshot = run_sync()
    summary = {
        "ok": True,
        "schema_version": snapshot["schema_version"],
        "sources_active": snapshot["sources_active"],
        "overrides_count": len(snapshot["overrides"]),
        "auto_admitted_count": len(snapshot["auto_admitted"]),
        "synced_at": snapshot["synced_at"],
        "out": os.environ.get("BENCHMARKS_SNAPSHOT_OUT", DEFAULT_SNAPSHOT_OUT),
    }
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
