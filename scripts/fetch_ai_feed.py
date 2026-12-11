#!/usr/bin/env python3
"""AIHOT Official OpenAPI v2.0 Sync Script.

Fetches public read-only feeds from https://aihot.news/api/v1 using pure Python
stdlib, respecting gzip compression, conditional ETag (If-None-Match / 304),
and polite request pacing, then atomically writes JSON + pre-compressed `.gz`
snapshots for Nginx `gzip_static`:

  1. ai-feed.json (+ .gz)        — selected (up to 100) + all (up to 120) + categories
  2. ai-hot-stories.json (+ .gz) — 48h Top 10 hot topics + hydrated story timelines
  3. ai-topics.json (+ .gz)      — offline company & technology topic aggregation

Usage:
  python3 scripts/fetch_ai_feed.py --out-dir /var/www/blog/dist/data \
      --state-file /tmp/aihot-feed-state.json
"""

from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import gzip
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

API_BASE = "https://aihot.news/api/v1"
USER_AGENT = "aihot-api/2.0.0 qianxi-blog-feed/1.0"
ATTRIBUTION = {"name": "AIHOT", "url": "https://aihot.news"}
DEFAULT_OUT_DIR = "/var/www/blog/dist/data"
DEFAULT_STATE_FILE = "/tmp/aihot-feed-state.json"
CST = dt.timezone(dt.timedelta(hours=8))

CATEGORY_LABELS: Dict[str, str] = {
    "firsthand": "一手",
    "ai-models": "模型",
    "model": "模型",
    "ai-products": "产品",
    "product": "产品",
    "industry": "行业",
    "paper": "论文",
    "tip": "教程",
    "tutorial": "教程",
    "opinion": "观点",
    "other": "其他",
}

# Curated topic definitions: (id, display_name, group, keywords, boundary_tokens)
# - `keywords`: case-insensitive substring match (CJK & multi-char phrases)
# - `boundary_tokens`: ASCII word-boundary regex match (avoids false positives like 'rag' in 'storage')
TOPIC_DEFINITIONS: List[Tuple[str, str, str, Tuple[str, ...], Tuple[str, ...]]] = [
    # Companies & Model Labs (15)
    ("openai", "OpenAI", "companies", ("openai", "chatgpt", "gpt-4", "gpt-5", "sora", "codex", "sam altman"), ("gpt", "o1", "o3", "o4")),
    ("anthropic", "Anthropic", "companies", ("anthropic", "claude", "sonnet", "opus", "haiku", "dario amodei"), ()),
    ("google", "Google", "companies", ("google", "deepmind", "gemini", "gemma", "notebooklm", "imagen", "antigravity", "谷歌"), ("veo",)),
    ("deepseek", "DeepSeek", "companies", ("deepseek", "深度求索"), ()),
    ("qwen", "Qwen", "companies", ("qwen", "通义", "千问", "alibaba", "阿里云", "阿里"), ("wan2",)),
    ("kimi", "Kimi", "companies", ("kimi", "moonshot", "月之暗面"), ()),
    ("minimax", "MiniMax", "companies", ("minimax", "海螺", "hailuo"), ()),
    ("glm", "GLM", "companies", ("智谱", "zhipu", "chatglm", "z-ai", "z.ai"), ("glm",)),
    ("grok", "Grok", "companies", ("grok", "x.ai", "elon musk", "马斯克"), ("xai",)),
    ("meta", "Meta", "companies", ("llama", "pytorch", "zuckerberg", "meta ai"), ("meta", "fair")),
    ("microsoft", "Microsoft", "companies", ("microsoft", "微软", "copilot", "azure ai", "phi-3", "phi-4"), ()),
    ("nvidia", "NVIDIA", "companies", ("nvidia", "英伟达", "blackwell", "nemotron", "tensorrt", "黄仁勋"), ("cuda", "h100", "h200", "b200")),
    ("huggingface", "Hugging Face", "companies", ("hugging face", "huggingface", "diffusers", "transformers"), ("hf",)),
    ("cursor", "Cursor", "companies", ("anysphere",), ("cursor",)),
    ("openrouter", "OpenRouter", "companies", ("openrouter",), ()),
    # Technology Directions (12)
    ("agent", "Agent", "technologies", ("智能体", "agentic", "multi-agent", "computer use", "openclaw", "autonomous"), ("agent", "agents", "claw")),
    ("ai-coding", "AI 编码", "technologies", ("coding", "编程", "编码", "代码", "claude code", "swe-bench", "vibe coding", "copilot", "codex"), ("ide", "code")),
    ("reasoning", "推理能力", "technologies", ("reasoning", "推理", "chain-of-thought", "test-time", "thinking", "思考", "数学"), ("cot", "rlvr", "math")),
    ("multimodal", "多模态", "technologies", ("multimodal", "多模态", "视觉", "图文"), ("vision", "vlm", "omni")),
    ("image-gen", "图像生成", "technologies", ("image generation", "图像生成", "文生图", "生图", "diffusion", "midjourney", "imagen", "绘图", "画图"), ("flux",)),
    ("ai-video", "AI 视频", "technologies", ("视频", "sora", "kling", "可灵", "runway", "seedance", "文生视频", "图生视频"), ("video", "veo")),
    ("speech-audio", "语音与音频", "technologies", ("语音", "音频", "转写", "转录", "播客", "音乐", "transcribe", "speech", "audio", "voice"), ("asr", "tts")),
    ("open-source", "开源生态", "technologies", ("open source", "open-source", "open-weight", "open weight", "开源", "权重", "github"), ()),
    ("deployment", "部署工程", "technologies", ("inference", "deploy", "vllm", "sglang", "quantization", "tensorrt", "ollama", "部署", "量化", "加速", "吞吐", "芯片", "算力", "基础设施"), ("fp8", "fp4", "int4", "onnx", "mlx", "gpu", "infra")),
    ("safety", "安全对齐", "technologies", ("safety", "alignment", "安全", "对齐", "红队", "red team", "jailbreak", "越狱", "幻觉", "hallucination", "隐私", "风险", "监管", "治理"), ()),
    ("mcp-tools", "MCP 与工具调用", "technologies", ("model context protocol", "tool use", "tool calling", "function calling", "工具调用", "插件", "skills"), ("mcp", "skill", "plugin")),
    ("rag-search", "RAG 与搜索", "technologies", ("retrieval", "检索", "搜索", "向量", "embedding", "rerank", "知识库", "记忆"), ("rag", "search", "memory")),
]

_BOUNDARY_REGEX_CACHE: Dict[str, re.Pattern[str]] = {}


def _now_cst_iso() -> str:
    return dt.datetime.now(CST).isoformat()


def _load_json_file(path: Path) -> Optional[Dict[str, Any]]:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return None


def _write_atomic_with_gz(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")

    tmp_json = path.with_name(f".{path.name}.tmp.{os.getpid()}")
    tmp_json.write_bytes(raw)
    os.replace(tmp_json, path)

    gz_path = path.with_name(f"{path.name}.gz")
    tmp_gz = path.with_name(f".{gz_path.name}.tmp.{os.getpid()}")
    gz_bytes = gzip.compress(raw, compresslevel=6)
    tmp_gz.write_bytes(gz_bytes)
    os.replace(tmp_gz, gz_path)


def _http_get_json(
    url: str,
    etag: Optional[str] = None,
    timeout: int = 30,
    retries: int = 1,
) -> Tuple[int, Optional[Dict[str, Any]], Optional[str]]:
    """GET JSON with gzip and conditional If-None-Match.

    Returns `(status_code, json_body_or_none, response_etag)`.
    On 304 Not Modified returns `(304, None, etag)`.
    """
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
    }
    if etag:
        headers["If-None-Match"] = etag

    req = urllib.request.Request(url, headers=headers)
    last_exc: Optional[BaseException] = None
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status_code = resp.status
                raw = resp.read()
                resp_headers = resp.headers
                if (resp_headers.get("Content-Encoding") or "").lower() == "gzip":
                    raw = gzip.decompress(raw)
                new_etag = resp_headers.get("ETag") or resp_headers.get("etag")
                body = json.loads(raw.decode("utf-8"))
                return status_code, body, new_etag
        except urllib.error.HTTPError as exc:
            if exc.code == 304:
                new_etag = exc.headers.get("ETag") or exc.headers.get("etag") or etag
                return 304, None, new_etag
            last_exc = exc
            if exc.code == 429 or exc.code < 500:
                raise
            if attempt < retries:
                time.sleep(1.5)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_exc = exc
            if attempt < retries:
                time.sleep(1.5)
    assert last_exc is not None
    raise last_exc


def _normalize_feed_item(raw: Dict[str, Any]) -> Dict[str, Any]:
    source = raw.get("source") if isinstance(raw.get("source"), dict) else {}
    links = raw.get("links") if isinstance(raw.get("links"), dict) else {}
    attr = raw.get("attribution") if isinstance(raw.get("attribution"), dict) else None
    source_name = source.get("name") or raw.get("sourceName") or ""
    aihot_link = links.get("aihot") or raw.get("aihotUrl") or ""
    original_link = links.get("original") or raw.get("url") or ""

    return {
        "id": raw.get("id") or "",
        "title": raw.get("title") or "",
        "originalTitle": raw.get("originalTitle") or "",
        "summary": raw.get("summary") or "",
        "reason": raw.get("reason") or "",
        "score": raw.get("score"),
        "selected": bool(raw.get("selected", False)),
        "category": raw.get("category") or "other",
        "publishedAt": raw.get("publishedAt") or raw.get("discoveredAt") or "",
        "discoveredAt": raw.get("discoveredAt") or "",
        "source": {"name": source_name},
        "sourceName": source_name,
        "links": {
            "original": original_link,
            "aihot": aihot_link,
        },
        "attribution": attr or {"name": "AIHOT", "url": aihot_link or ATTRIBUTION["url"]},
    }


def _build_categories(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    counts: Dict[str, int] = {}
    for item in items:
        cat = str(item.get("category") or "other").strip() or "other"
        counts[cat] = counts.get(cat, 0) + 1

    ordered_keys = ["firsthand", "ai-models", "ai-products", "industry", "paper", "tip", "opinion"]
    result: List[Dict[str, Any]] = []
    seen = set()
    for key in ordered_keys:
        if key in counts:
            result.append({"id": key, "label": CATEGORY_LABELS.get(key, key), "count": counts[key]})
            seen.add(key)
    for key, cnt in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        if key not in seen:
            result.append({"id": key, "label": CATEGORY_LABELS.get(key, key), "count": cnt})
    return result


def fetch_feed(out_dir: Path, state: Dict[str, Any]) -> Dict[str, Any]:
    """Fetch selected (limit=100) + all (up to 120 via cursor) and write ai-feed.json(.gz)."""
    feed_path = out_dir / "ai-feed.json"
    prev = _load_json_file(feed_path) or {}
    etags: Dict[str, str] = state.setdefault("etags", {})

    # 1. Selected items (limit=100)
    selected_url = f"{API_BASE}/items?mode=selected&limit=100"
    prev_selected = prev.get("selected") if isinstance(prev.get("selected"), list) else None
    sel_etag = etags.get("items_selected") if prev_selected is not None else None
    status_sel, data_sel, new_sel_etag = _http_get_json(selected_url, etag=sel_etag)
    if status_sel == 304 and prev_selected is not None:
        selected_items = prev_selected
    else:
        raw_sel = (data_sel or {}).get("items") or []
        selected_items = [_normalize_feed_item(x) for x in raw_sel if isinstance(x, dict)]
        if new_sel_etag:
            etags["items_selected"] = new_sel_etag

    time.sleep(0.15)

    # 2. All items (up to 120: API caps limit at 100, so fetch page 1=100 + optional page 2=20 via cursor)
    all_url_p1 = f"{API_BASE}/items?mode=all&limit=100"
    prev_all = prev.get("all") if isinstance(prev.get("all"), list) else None
    all_etag = etags.get("items_all_p1") if prev_all is not None else None
    status_all, data_all, new_all_etag = _http_get_json(all_url_p1, etag=all_etag)
    if status_all == 304 and prev_all is not None:
        all_items = prev_all
    else:
        raw_all: List[Dict[str, Any]] = [
            x for x in ((data_all or {}).get("items") or []) if isinstance(x, dict)
        ]
        page_info = (data_all or {}).get("page") or {}
        next_cursor = page_info.get("nextCursor")
        if page_info.get("hasMore") and next_cursor and len(raw_all) < 120:
            time.sleep(0.15)
            extra_limit = min(100, 120 - len(raw_all))
            p2_url = f"{API_BASE}/items?{urllib.parse.urlencode({'mode': 'all', 'limit': str(extra_limit), 'cursor': str(next_cursor)})}"
            try:
                _, data_p2, _ = _http_get_json(p2_url)
                seen_ids = {x.get("id") for x in raw_all if x.get("id")}
                for item in (data_p2 or {}).get("items") or []:
                    if isinstance(item, dict) and item.get("id") not in seen_ids:
                        raw_all.append(item)
                        seen_ids.add(item.get("id"))
            except Exception as exc:
                print(f"[warn] ai-feed page2 skipped: {exc}", file=sys.stderr)
        all_items = [_normalize_feed_item(x) for x in raw_all[:120]]
        if new_all_etag:
            etags["items_all_p1"] = new_all_etag

    payload = {
        "updated_at": _now_cst_iso(),
        "attribution": ATTRIBUTION,
        "selected": selected_items,
        "all": all_items,
        "categories": _build_categories(all_items or selected_items),
    }
    _write_atomic_with_gz(feed_path, payload)
    return payload


def _extract_story_id(topic: Dict[str, Any]) -> Optional[str]:
    sid = topic.get("storyPublicId")
    if isinstance(sid, str) and sid.strip():
        return sid.strip()
    links = topic.get("links") if isinstance(topic.get("links"), dict) else {}
    story_url = links.get("story")
    if isinstance(story_url, str) and "/story/" in story_url:
        tail = story_url.rstrip("/").split("/story/", 1)[-1].split("?", 1)[0].strip()
        if tail:
            return tail
    return None


def fetch_hot_stories(out_dir: Path, state: Dict[str, Any]) -> Dict[str, Any]:
    """Fetch hot-topics Top 10 + hydrate each story via /stories/{storyPublicId}."""
    stories_path = out_dir / "ai-hot-stories.json"
    prev = _load_json_file(stories_path) or {}
    prev_items = prev.get("items") if isinstance(prev.get("items"), list) else None
    prev_story_by_id: Dict[str, Dict[str, Any]] = {}
    if prev_items:
        for entry in prev_items:
            if isinstance(entry, dict):
                sid = _extract_story_id(entry)
                if sid and isinstance(entry.get("story"), dict):
                    prev_story_by_id[sid] = entry["story"]

    etags: Dict[str, str] = state.setdefault("etags", {})
    hot_url = f"{API_BASE}/hot-topics"
    hot_etag = etags.get("hot_topics") if prev_items is not None else None
    status_hot, data_hot, new_hot_etag = _http_get_json(hot_url, etag=hot_etag)

    if status_hot == 304 and prev_items is not None:
        raw_topics = [
            {k: v for k, v in item.items() if k != "story"}
            for item in prev_items[:10]
            if isinstance(item, dict)
        ]
    else:
        raw_topics = [
            x for x in ((data_hot or {}).get("items") or [])[:10] if isinstance(x, dict)
        ]
        if new_hot_etag:
            etags["hot_topics"] = new_hot_etag

    hydrated: List[Dict[str, Any]] = []
    active_story_keys = set()

    for idx, topic in enumerate(raw_topics):
        sid = _extract_story_id(topic)
        story_obj: Optional[Dict[str, Any]] = None
        if sid:
            etag_key = f"story:{sid}"
            active_story_keys.add(etag_key)
            cached_story = prev_story_by_id.get(sid)
            story_etag = etags.get(etag_key) if cached_story is not None else None
            if idx > 0:
                time.sleep(0.15)
            try:
                st_code, st_data, new_st_etag = _http_get_json(
                    f"{API_BASE}/stories/{urllib.parse.quote(sid, safe='')}",
                    etag=story_etag,
                )
                if st_code == 304 and cached_story is not None:
                    story_obj = cached_story
                elif isinstance(st_data, dict):
                    story_obj = st_data.get("story") if isinstance(st_data.get("story"), dict) else st_data
                    if new_st_etag:
                        etags[etag_key] = new_st_etag
            except Exception as exc:
                print(f"[warn] story {sid} fetch degraded: {exc}", file=sys.stderr)
                story_obj = cached_story

        enriched = dict(topic)
        enriched["story"] = story_obj
        hydrated.append(enriched)

    # Prune old story ETags so state file stays small
    for old_key in [k for k in list(etags.keys()) if k.startswith("story:") and k not in active_story_keys]:
        etags.pop(old_key, None)

    payload = {
        "updated_at": _now_cst_iso(),
        "attribution": ATTRIBUTION,
        "items": hydrated,
    }
    _write_atomic_with_gz(stories_path, payload)
    return payload


def _matches_topic(
    haystack: str,
    keywords: Tuple[str, ...],
    boundary_tokens: Tuple[str, ...],
) -> bool:
    for kw in keywords:
        if kw in haystack:
            return True
    for tok in boundary_tokens:
        pat = _BOUNDARY_REGEX_CACHE.get(tok)
        if pat is None:
            pat = re.compile(rf"(?<![a-z0-9]){re.escape(tok)}(?![a-z0-9])")
            _BOUNDARY_REGEX_CACHE[tok] = pat
        if pat.search(haystack):
            return True
    return False


def build_topics(
    out_dir: Path,
    feed_data: Dict[str, Any],
    hot_data: Dict[str, Any],
) -> Dict[str, Any]:
    """Build ai-topics.json(.gz) offline from fetched items and hot topics."""
    merged_by_key: Dict[str, Dict[str, Any]] = {}

    def _add_candidate(item: Dict[str, Any]) -> None:
        key = str(item.get("id") or item.get("title") or "").strip()
        if not key:
            return
        if key not in merged_by_key:
            merged_by_key[key] = item

    for item in feed_data.get("selected") or []:
        if isinstance(item, dict):
            _add_candidate(item)
    for item in feed_data.get("all") or []:
        if isinstance(item, dict):
            _add_candidate(item)

    for ht in hot_data.get("items") or []:
        if not isinstance(ht, dict):
            continue
        story = ht.get("story") if isinstance(ht.get("story"), dict) else {}
        source = ht.get("source") if isinstance(ht.get("source"), dict) else {}
        links = ht.get("links") if isinstance(ht.get("links"), dict) else {}
        normalized_ht = {
            "id": ht.get("id") or ht.get("storyPublicId") or "",
            "title": ht.get("title") or "",
            "originalTitle": "",
            "summary": (story.get("digest") or story.get("latest") or "")[:400],
            "reason": "",
            "score": None,
            "selected": True,
            "category": "hot-topic",
            "publishedAt": ht.get("latestAt") or story.get("latestAt") or "",
            "discoveredAt": ht.get("latestAt") or "",
            "source": {"name": source.get("name") or "AIHOT 热榜"},
            "sourceName": source.get("name") or "AIHOT 热榜",
            "links": {
                "original": links.get("original") or "",
                "aihot": links.get("story") or links.get("aihot") or "",
            },
            "attribution": ATTRIBUTION,
        }
        _add_candidate(normalized_ht)

    candidates = list(merged_by_key.values())
    indexed_haystacks: List[Tuple[Dict[str, Any], str]] = []
    for item in candidates:
        parts = [
            str(item.get("title") or ""),
            str(item.get("originalTitle") or ""),
            str(item.get("summary") or ""),
            str(item.get("reason") or ""),
            str(item.get("sourceName") or ""),
        ]
        indexed_haystacks.append((item, " ".join(parts).lower()))

    companies: List[Dict[str, Any]] = []
    technologies: List[Dict[str, Any]] = []

    for topic_id, name, group, keywords, boundary_tokens in TOPIC_DEFINITIONS:
        matched: List[Dict[str, Any]] = []
        for item, haystack in indexed_haystacks:
            if _matches_topic(haystack, keywords, boundary_tokens):
                matched.append(item)

        matched.sort(
            key=lambda it: (
                str(it.get("publishedAt") or it.get("discoveredAt") or ""),
                int(it.get("score") or 0),
            ),
            reverse=True,
        )
        top_items = matched[:20]
        latest_at = (
            (top_items[0].get("publishedAt") or top_items[0].get("discoveredAt") or None)
            if top_items
            else None
        )
        topic_entry = {
            "id": topic_id,
            "name": name,
            "group": group,
            "count": len(matched),
            "latest_at": latest_at,
            "items": top_items,
        }
        if group == "companies":
            companies.append(topic_entry)
        else:
            technologies.append(topic_entry)

    payload = {
        "updated_at": _now_cst_iso(),
        "attribution": ATTRIBUTION,
        "companies": companies,
        "technologies": technologies,
        "topics": companies + technologies,
    }
    _write_atomic_with_gz(out_dir / "ai-topics.json", payload)
    return payload


def _load_state(state_path: Path) -> Dict[str, Any]:
    data = _load_json_file(state_path)
    return data if isinstance(data, dict) else {}


def _save_state(state_path: Path, state: Dict[str, Any]) -> None:
    try:
        state_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = state_path.with_name(f".{state_path.name}.tmp.{os.getpid()}")
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, state_path)
    except Exception as exc:
        print(f"[warn] failed to save state {state_path}: {exc}", file=sys.stderr)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Sync AIHOT OpenAPI v2.0 static JSON feeds")
    parser.add_argument(
        "--out-dir",
        default=os.environ.get("AIHOT_FEED_OUT_DIR", DEFAULT_OUT_DIR),
        help=f"Output directory for JSON + .gz files (default: {DEFAULT_OUT_DIR})",
    )
    parser.add_argument(
        "--state-file",
        default=os.environ.get("AIHOT_FEED_STATE_FILE", DEFAULT_STATE_FILE),
        help=f"Path to persistent ETag state JSON (default: {DEFAULT_STATE_FILE})",
    )
    args = parser.parse_args(argv)

    out_dir = Path(args.out_dir)
    state_path = Path(args.state_file)
    state_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = state_path.with_name(f"{state_path.name}.lock")

    with lock_path.open("w", encoding="utf-8") as lock_fp:
        try:
            fcntl.flock(lock_fp.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("[info] another fetch_ai_feed instance is already running; skipping.")
            return 0

        state = _load_state(state_path)
        feed_data = fetch_feed(out_dir, state)
        time.sleep(0.15)
        hot_data = fetch_hot_stories(out_dir, state)
        topics_data = build_topics(out_dir, feed_data, hot_data)
        _save_state(state_path, state)

        print(
            f"[ok] synced AIHOT feeds to {out_dir}: "
            f"selected={len(feed_data['selected'])}, "
            f"all={len(feed_data['all'])}, "
            f"hot_stories={len(hot_data['items'])}, "
            f"topics={len(topics_data['topics'])} "
            f"(companies={len(topics_data['companies'])}, technologies={len(topics_data['technologies'])})"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
