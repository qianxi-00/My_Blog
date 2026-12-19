"""双擎联网检索与网页正文抽取模块（AnySearch 主用双 Key 轮询 + DeepSeek 纯工具端点备援）。

安全硬红线：
1. 绝不硬编码任何密钥或服务器 IP，全部从环境变量 / settings 读取。
2. AnySearch `/v1/extract` 严格单字段 JSON `{"url": url}`（传多余字段会被 AnySearch 拒返 HTTP 400）。
3. DeepSeek Key 严格通过 `_ALLOWED_DEEPSEEK_PATHS` 白名单断言锁死在
   `/v1/tools/search` 与 `/v1/tools/fetch`，100% 杜绝调用任何聊天/推理模型端点。
"""
from __future__ import annotations

import asyncio
import datetime as _dt
import logging
import os
import re
import time
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx

logger = logging.getLogger(__name__)

_UA = "qianxi-blog-hotspot-pipeline/2.0"
_DEFAULT_ANYSEARCH_BASE = "https://api.anysearch.com"
_DEFAULT_DEEPSEEK_BASE = "https://api.deepseek.com"
_DEFAULT_DEEPSEEK_DAILY_CAP = 200

_ANYSEARCH_CONCURRENCY = 4  # 远低于 AnySearch 10 QPS 上限
_DEEPSEEK_CONCURRENCY = 2   # 远低于 DeepSeek Tools 5 QPS 上限
_ANYSEARCH_429_COOLDOWN_SECONDS = 60.0

# 硬安全护栏：DeepSeek 搜索专用 Key 永远只允许访问这两个纯工具路径
_ALLOWED_DEEPSEEK_PATHS = frozenset({"/v1/tools/search", "/v1/tools/fetch"})

# 模块级运行状态（可通过 reset_search_state() 在单测中清零）
_anysearch_rr_index: int = 0
_anysearch_cooldown_until: dict[str, float] = {}
_deepseek_daily_date: str = ""
_deepseek_daily_count: int = 0

_loop_semaphores: dict[tuple[int, str], asyncio.Semaphore] = {}

_stats: dict[str, int] = {
    "anysearch_search_calls": 0,
    "anysearch_extract_calls": 0,
    "anysearch_402_events": 0,
    "anysearch_429_events": 0,
    "anysearch_errors": 0,
    "deepseek_search_calls": 0,
    "deepseek_fetch_calls": 0,
    "deepseek_errors": 0,
    "deepseek_cap_hits": 0,
}


def _read_setting(name: str, default: Any = "") -> Any:
    """优先读 os.environ（便于单测 patch.dict），否则回退 app.core.config.settings。"""
    if name in os.environ:
        return os.environ[name]
    try:
        from app.core.config import settings

        val = getattr(settings, name, None)
        if val is not None and val != "":
            return val
    except Exception:
        pass
    return default


def _get_anysearch_keys() -> list[str]:
    raw = str(_read_setting("ANYSEARCH_API_KEYS", "") or "").strip()
    if not raw:
        raw = str(_read_setting("ANYSEARCH_API_KEY", "") or "").strip()
    if not raw:
        return []
    seen: set[str] = set()
    keys: list[str] = []
    for part in raw.split(","):
        k = part.strip()
        if k and k not in seen:
            seen.add(k)
            keys.append(k)
    return keys


def _get_anysearch_base() -> str:
    base = str(_read_setting("ANYSEARCH_API_BASE", _DEFAULT_ANYSEARCH_BASE) or _DEFAULT_ANYSEARCH_BASE).strip()
    return base.rstrip("/") or _DEFAULT_ANYSEARCH_BASE


def _get_deepseek_key() -> str:
    key = str(_read_setting("DEEPSEEK_SEARCH_API_KEY", "") or "").strip()
    if key:
        return key
    return str(_read_setting("DEEPSEEK_API_KEY", "") or "").strip()


def _get_deepseek_base() -> str:
    base = str(_read_setting("DEEPSEEK_SEARCH_API_BASE", _DEFAULT_DEEPSEEK_BASE) or _DEFAULT_DEEPSEEK_BASE).strip()
    return base.rstrip("/") or _DEFAULT_DEEPSEEK_BASE


def _get_deepseek_daily_cap() -> int:
    raw = _read_setting("DEEPSEEK_SEARCH_DAILY_CAP", _DEFAULT_DEEPSEEK_DAILY_CAP)
    try:
        return max(0, int(raw))
    except (TypeError, ValueError):
        return _DEFAULT_DEEPSEEK_DAILY_CAP


def _get_semaphore(name: str, limit: int) -> asyncio.Semaphore:
    """按当前运行中的 event loop 懒创建信号量，避免跨 asyncio.run 报错。"""
    loop = asyncio.get_running_loop()
    key = (id(loop), name)
    sem = _loop_semaphores.get(key)
    if sem is None:
        # 清理已关闭 loop 的旧条目，防止内存滞留
        if len(_loop_semaphores) > 16:
            _loop_semaphores.clear()
        sem = asyncio.Semaphore(limit)
        _loop_semaphores[key] = sem
    return sem


def _next_utc_midnight_ts(now: _dt.datetime | None = None) -> float:
    """计算下一个 00:00 UTC（北京时间 08:00）的 Unix 时间戳。"""
    dt = now or _dt.datetime.now(_dt.timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=_dt.timezone.utc)
    nxt = (dt.astimezone(_dt.timezone.utc) + _dt.timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return nxt.timestamp()


def _utc_today_str() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%d")


def _sync_deepseek_day() -> None:
    global _deepseek_daily_date, _deepseek_daily_count
    today = _utc_today_str()
    if _deepseek_daily_date != today:
        _deepseek_daily_date = today
        _deepseek_daily_count = 0


def _mask_key(key: str, idx: int) -> str:
    if len(key) <= 4:
        return f"key#{idx}"
    return f"key#{idx}(...{key[-4:]})"


def reset_search_state() -> None:
    """重置轮询游标、冷却状态、日配额计数与诊断统计（主要用于单测）。"""
    global _anysearch_rr_index, _deepseek_daily_date, _deepseek_daily_count
    _anysearch_rr_index = 0
    _anysearch_cooldown_until.clear()
    _deepseek_daily_date = ""
    _deepseek_daily_count = 0
    _loop_semaphores.clear()
    for k in _stats:
        _stats[k] = 0


def get_search_stats() -> dict[str, Any]:
    """返回脱敏后的搜索模块运行统计（绝不包含明文 API Key）。"""
    _sync_deepseek_day()
    now = time.time()
    keys = _get_anysearch_keys()
    available = 0
    cooldowns: dict[str, float] = {}
    for idx, key in enumerate(keys):
        until = _anysearch_cooldown_until.get(key, 0.0)
        if until > now:
            cooldowns[_mask_key(key, idx)] = round(until - now, 1)
        else:
            available += 1
    return {
        **_stats,
        "anysearch_keys_configured": len(keys),
        "anysearch_keys_available": available,
        "anysearch_cooldowns": cooldowns,
        "deepseek_configured": bool(_get_deepseek_key()),
        "deepseek_daily_date": _deepseek_daily_date,
        "deepseek_daily_count": _deepseek_daily_count,
        "deepseek_daily_cap": _get_deepseek_daily_cap(),
    }


def _pick_anysearch_order(keys: list[str]) -> list[tuple[int, str]]:
    """从当前轮询游标出发，返回所有未处于冷却期的 (idx, key) 列表。"""
    global _anysearch_rr_index
    if not keys:
        return []
    now = time.time()
    n = len(keys)
    start = _anysearch_rr_index % n
    _anysearch_rr_index = (start + 1) % n
    ordered: list[tuple[int, str]] = []
    for offset in range(n):
        idx = (start + offset) % n
        key = keys[idx]
        until = _anysearch_cooldown_until.get(key, 0.0)
        if until > now:
            continue
        ordered.append((idx, key))
    return ordered


async def _anysearch_post(
    path: str,
    payload: dict[str, Any],
    *,
    timeout: float = 20.0,
) -> tuple[bool, dict[str, Any] | None]:
    """使用 AnySearch 双 Key 池发 POST 请求，自动处理 402/429 冷却并故障转移。

    返回 (succeeded, parsed_json)。
    """
    keys = _get_anysearch_keys()
    if not keys:
        return False, None

    candidates = _pick_anysearch_order(keys)
    if not candidates:
        return False, None

    if path == "/v1/extract":
        # 严格校验单字段契约，避免传入未知字段触发 AnySearch HTTP 400
        assert set(payload.keys()) == {"url"}, "AnySearch /v1/extract payload must contain ONLY 'url'"

    url = f"{_get_anysearch_base()}{path}"
    sem = _get_semaphore("anysearch", _ANYSEARCH_CONCURRENCY)

    async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=10.0)) as client:
        for idx, key in candidates:
            try:
                async with sem:
                    if path == "/v1/search":
                        _stats["anysearch_search_calls"] += 1
                    elif path == "/v1/extract":
                        _stats["anysearch_extract_calls"] += 1
                    resp = await client.post(
                        url,
                        json=payload,
                        headers={
                            "Authorization": f"Bearer {key}",
                            "Content-Type": "application/json",
                            "User-Agent": _UA,
                        },
                    )
                status = resp.status_code
                if status == 402:
                    _anysearch_cooldown_until[key] = _next_utc_midnight_ts()
                    _stats["anysearch_402_events"] += 1
                    logger.warning("AnySearch %s returned 402; cooled down until 00:00 UTC", _mask_key(key, idx))
                    continue
                if status == 429:
                    _anysearch_cooldown_until[key] = time.time() + _ANYSEARCH_429_COOLDOWN_SECONDS
                    _stats["anysearch_429_events"] += 1
                    logger.warning("AnySearch %s returned 429; cooled down for 60s", _mask_key(key, idx))
                    continue
                if status >= 400:
                    _stats["anysearch_errors"] += 1
                    logger.warning("AnySearch %s %s returned HTTP %s", _mask_key(key, idx), path, status)
                    continue
                data = resp.json()
                if isinstance(data, dict):
                    code = data.get("code")
                    if code is not None and str(code) != "0":
                        _stats["anysearch_errors"] += 1
                        logger.warning(
                            "AnySearch %s %s returned envelope code=%s msg=%s",
                            _mask_key(key, idx),
                            path,
                            code,
                            str(data.get("message") or "")[:120],
                        )
                        continue
                    return True, data
                _stats["anysearch_errors"] += 1
            except Exception as exc:
                _stats["anysearch_errors"] += 1
                logger.warning("AnySearch %s %s failed: %s", _mask_key(key, idx), path, exc)
                continue

    return False, None


async def _deepseek_tool_post(
    path: str,
    payload: dict[str, Any],
    *,
    timeout: float = 20.0,
) -> dict[str, Any] | None:
    """DeepSeek 纯工具端点 POST（硬白名单断言，0% 可能误调 LLM 聊天/模型端点）。"""
    global _deepseek_daily_count

    if path not in _ALLOWED_DEEPSEEK_PATHS:
        raise AssertionError(
            f"Blocked disallowed DeepSeek path {path!r}; only {sorted(_ALLOWED_DEEPSEEK_PATHS)} are permitted"
        )

    ds_key = _get_deepseek_key()
    if not ds_key:
        return None

    _sync_deepseek_day()
    cap = _get_deepseek_daily_cap()
    if _deepseek_daily_count >= cap:
        _stats["deepseek_cap_hits"] += 1
        logger.warning("DeepSeek search daily cap reached (%s/%s)", _deepseek_daily_count, cap)
        return None

    url = f"{_get_deepseek_base()}{path}"
    sem = _get_semaphore("deepseek", _DEEPSEEK_CONCURRENCY)

    try:
        async with sem:
            _sync_deepseek_day()
            if _deepseek_daily_count >= cap:
                _stats["deepseek_cap_hits"] += 1
                return None
            _deepseek_daily_count += 1
            if path == "/v1/tools/search":
                _stats["deepseek_search_calls"] += 1
            elif path == "/v1/tools/fetch":
                _stats["deepseek_fetch_calls"] += 1

            async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=10.0)) as client:
                resp = await client.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {ds_key}",
                        "Content-Type": "application/json",
                        "User-Agent": _UA,
                    },
                )
        if resp.status_code >= 400:
            _stats["deepseek_errors"] += 1
            logger.warning("DeepSeek %s returned HTTP %s", path, resp.status_code)
            return None
        data = resp.json()
        return data if isinstance(data, dict) else None
    except Exception as exc:
        _stats["deepseek_errors"] += 1
        logger.warning("DeepSeek %s failed: %s", path, exc)
        return None


def _parse_anysearch_results(body: dict[str, Any]) -> list[dict[str, Any]]:
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    raw_items = data.get("results") if isinstance(data, dict) else None
    if not isinstance(raw_items, list):
        raw_items = body.get("results") if isinstance(body.get("results"), list) else []

    out: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        url = str(item.get("url") or item.get("link") or "").strip()
        if not title and not url:
            continue
        snippet = str(item.get("snippet") or item.get("summary") or item.get("description") or "").strip()
        content = str(item.get("content") or item.get("markdown") or "").strip()
        published_at = str(
            item.get("published_at") or item.get("publishedAt") or item.get("date") or ""
        ).strip()
        out.append(
            {
                "title": title or url,
                "url": url,
                "snippet": snippet,
                "content": content,
                "published_at": published_at,
                "source": "anysearch",
            }
        )
    return out


def _parse_deepseek_results(body: dict[str, Any]) -> list[dict[str, Any]]:
    raw_items = body.get("results")
    if not isinstance(raw_items, list) and isinstance(body.get("data"), dict):
        raw_items = body["data"].get("results")
    if not isinstance(raw_items, list):
        return []

    out: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        url = str(item.get("url") or "").strip()
        if not title and not url:
            continue
        summary = str(item.get("summary") or "").strip()
        snippet = str(item.get("snippet") or summary).strip()
        content = str(item.get("content") or summary or snippet).strip()
        published_at = str(item.get("date") or item.get("published_at") or "").strip()
        out.append(
            {
                "title": title or url,
                "url": url,
                "summary": summary,
                "snippet": snippet,
                "content": content,
                "published_at": published_at,
                "site_name": str(item.get("site_name") or "").strip(),
                "authority": item.get("authority"),
                "rerank_score": item.get("rerank_score"),
                "source": "deepseek",
            }
        )
    return out


def _format_extracted(body: dict[str, Any]) -> str:
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    if not isinstance(data, dict):
        return ""
    if isinstance(data.get("result"), dict):
        data = data["result"]
    title = str(data.get("title") or "").strip()
    content = str(
        data.get("content") or data.get("markdown") or data.get("text") or ""
    ).strip()
    if not content:
        return title
    if title and not content.lstrip("# ").startswith(title[:40]):
        return f"# {title}\n\n{content}"
    return content


_TRACKING_QUERY_EXACT = frozenset({
    "fbclid", "gclid", "msclkid", "yclid", "mc_cid", "mc_eid",
    "spm", "ref_src", "ref_url", "igshid",
})

_PLACEHOLDER_DOMAINS = frozenset({
    "example.com", "example.org", "example.net", "placeholder.com",
    "localhost", "127.0.0.1", "0.0.0.0", "test.com", "invalid",
    "foo.bar", "your-domain.com", "yourdomain.com",
})

# 一手权威学术论文与开源代码/权重平台（最高优先级）
_TIER1_PRIMARY_DOMAINS = frozenset({
    "arxiv.org",
    "ar5iv.labs.arxiv.org",
    "github.com",
    "huggingface.co",
    "openreview.net",
    "aclanthology.org",
    "proceedings.neurips.cc",
    "proceedings.mlr.press",
    "papers.nips.cc",
    "paperswithcode.com",
    "dl.acm.org",
    "ieeexplore.ieee.org",
    "nature.com",
    "science.org",
})

# 一手 AI 实验室、硬件厂商与主流工程官方技术博客/文档（次高优先级）
_TIER2_OFFICIAL_DOMAINS = frozenset({
    "openai.com",
    "anthropic.com",
    "deepmind.google",
    "ai.google.dev",
    "blog.google",
    "research.google",
    "ai.meta.com",
    "engineering.fb.com",
    "deepseek.com",
    "mistral.ai",
    "cohere.com",
    "x.ai",
    "developer.nvidia.com",
    "blogs.nvidia.com",
    "docs.nvidia.com",
    "pytorch.org",
    "vllm.ai",
    "docs.vllm.ai",
    "triton-lang.org",
    "blog.cloudflare.com",
    "developers.cloudflare.com",
    "aws.amazon.com",
    "research.microsoft.com",
    "devblogs.microsoft.com",
    "distill.pub",
    "transformer-circuits.pub",
    "lilianweng.github.io",
    "karpathy.github.io",
    "colah.github.io",
    "qwenlm.github.io",
})


def _is_placeholder_host(host: str) -> bool:
    h = host.lower().strip(".")
    if not h:
        return True
    if h in _PLACEHOLDER_DOMAINS:
        return True
    if h.endswith((".example.com", ".example.org", ".example.net", ".local", ".invalid", ".localhost")):
        return True
    return False


def _canonicalize_search_url(raw_url: str) -> tuple[str, str, str]:
    """规范化检索 URL：剥离 utm_* / 追踪参数与末尾斜杠，返回 (dedup_key, clean_url, host)。"""
    raw = str(raw_url or "").strip()
    if not raw:
        return "", "", ""
    try:
        parts = urlsplit(raw)
    except ValueError:
        return "", "", ""

    scheme = (parts.scheme or "").lower()
    if scheme not in ("http", "https"):
        return "", "", ""
    host = (parts.hostname or "").lower()
    if not host:
        return "", "", ""

    port = parts.port
    if (scheme == "http" and port == 80) or (scheme == "https" and port == 443):
        port = None
    netloc = f"{host}:{port}" if port else host

    # 剥离末尾斜杠（保留内部路径结构）
    path = re.sub(r"/+$", "", parts.path or "")

    # 过滤 utm_* 与常见广告/来源追踪参数，保留语义查询参数
    clean_params = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=False)
        if not k.lower().startswith("utm_") and k.lower() not in _TRACKING_QUERY_EXACT
    ]
    clean_query = urlencode(clean_params, doseq=True)

    clean_url = urlunsplit((scheme, netloc, path, clean_query, ""))

    # dedup_key 归一 http/https 与 www. 前缀，按参数名排序避免参数顺序不同导致重复
    dedup_host = host[4:] if host.startswith("www.") else host
    dedup_netloc = f"{dedup_host}:{port}" if port else dedup_host
    dedup_query = urlencode(sorted(clean_params), doseq=True)
    dedup_key = f"{dedup_netloc}{path}" + (f"?{dedup_query}" if dedup_query else "")
    return dedup_key, clean_url, host


def _authority_score(host: str) -> int:
    """按信源权威度分层打分（高信噪比一手论文/开源仓/官方技术博客优先）。"""
    h = host.lower()
    bare = h[4:] if h.startswith("www.") else h
    if bare in _TIER1_PRIMARY_DOMAINS or any(bare.endswith("." + d) for d in ("arxiv.org", "github.com", "huggingface.co")):
        return 300
    if bare in _TIER2_OFFICIAL_DOMAINS or any(
        bare.endswith("." + d) for d in ("openai.com", "anthropic.com", "deepmind.google", "nvidia.com", "pytorch.org", "deepseek.com")
    ):
        return 200
    return 100


def deduplicate_and_rank_search_hits(hits: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """纯函数：对检索命中结果执行 URL 消毒去重、过滤死占位域名，并置顶高信噪比一手权威信源。

    - 规范化 URL：剥离 `utm_*` 等追踪参数、fragment 与末尾斜杠（不修改入参 dict）；
    - 过滤死占位域名（`example.com` / `example.org` / `localhost` 等）与非 http(s) 链接；
    - 权威信源排序：`arxiv.org` / `github.com` / `huggingface.co` > 官方技术博客 > 普通网页，同层级保持原始相对顺序。
    """
    if not hits:
        return []

    deduped: dict[str, tuple[int, int, dict[str, Any]]] = {}
    for idx, raw_hit in enumerate(hits):
        if not isinstance(raw_hit, dict):
            continue
        dedup_key, clean_url, host = _canonicalize_search_url(str(raw_hit.get("url") or ""))
        if not dedup_key or _is_placeholder_host(host):
            continue

        item = dict(raw_hit)
        item["url"] = clean_url
        score = _authority_score(host)

        existing = deduped.get(dedup_key)
        if existing is None:
            deduped[dedup_key] = (score, idx, item)
        else:
            prev_score, prev_idx, prev_item = existing
            # 合并补齐缺失字段，优先保留 https URL 与更长摘要/正文
            merged = dict(prev_item)
            if clean_url.startswith("https://") and not str(merged.get("url") or "").startswith("https://"):
                merged["url"] = clean_url
            for field in ("title", "snippet", "summary", "content", "published_at"):
                if len(str(item.get(field) or "")) > len(str(merged.get(field) or "")):
                    merged[field] = item[field]
            deduped[dedup_key] = (max(prev_score, score), prev_idx, merged)

    ranked = sorted(deduped.values(), key=lambda entry: (-entry[0], entry[1]))
    return [entry[2] for entry in ranked]


async def search_web(query: str, max_results: int = 6) -> list[dict[str, Any]]:
    """双擎联网检索：优先 AnySearch 双 Key 轮询，全部失败/耗尽时降级 DeepSeek `/v1/tools/search`。"""
    cleaned = re.sub(r"\s+", " ", str(query or "")).strip()
    if not cleaned:
        return []
    limit = max(1, min(int(max_results or 6), 20))

    # 1. Primary: AnySearch /v1/search
    ok, body = await _anysearch_post(
        "/v1/search",
        {
            "query": cleaned,
            "max_results": limit,
            "format": "markdown",
        },
    )
    if ok and body is not None:
        parsed = _parse_anysearch_results(body)
        ranked = deduplicate_and_rank_search_hits(parsed)
        return (ranked or parsed)[:limit]

    # 2. Fallback: DeepSeek /v1/tools/search (strictly guarded)
    ds_body = await _deepseek_tool_post(
        "/v1/tools/search",
        {
            "query": cleaned[:120],
            "count": min(limit, 10),
            "need_content": False,
        },
    )
    if ds_body is not None:
        parsed = _parse_deepseek_results(ds_body)
        ranked = deduplicate_and_rank_search_hits(parsed)
        return (ranked or parsed)[:limit]

    return []


async def extract_url_content(url: str) -> str:
    """双擎网页正文抽取：优先 AnySearch `/v1/extract`（严格单字段），备援 DeepSeek `/v1/tools/fetch`。"""
    cleaned_url = str(url or "").strip()
    if not cleaned_url or not re.match(r"^https?://", cleaned_url, re.I):
        return ""

    # 1. Primary: AnySearch /v1/extract — STRICT single-field payload {"url": url}
    ok, body = await _anysearch_post("/v1/extract", {"url": cleaned_url})
    if ok and body is not None:
        extracted = _format_extracted(body)
        if extracted:
            return extracted

    # 2. Fallback: DeepSeek /v1/tools/fetch (strictly guarded)
    ds_body = await _deepseek_tool_post("/v1/tools/fetch", {"url": cleaned_url})
    if ds_body is not None:
        return _format_extracted(ds_body)

    return ""
